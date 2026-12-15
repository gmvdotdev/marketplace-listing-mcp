import { z } from 'zod/v4';
import { DomainError, STOP_WORDS, requireByteLimit, utf8Bytes, words } from '../lib/common.mjs';

const BYTE_LIMIT = 249;
const PROMOTIONAL_TERMS = [
  'best', 'bestseller', 'best seller', 'cheapest', 'free shipping', 'guaranteed',
  'number one', 'no 1', 'top rated', 'lowest price', 'limited time', 'money back',
];

const keywordInput = z.union([z.string().max(100_000), z.array(z.string().max(1_000)).min(1).max(1_000)]);
export const backendKeywordSchema = z.strictObject({
  keywords: keywordInput.describe('Candidate keywords in priority order, as a string or an array of phrases.'),
  title: z.string().max(10_000).default('').describe('Current listing title.'),
  bullets: z.array(z.string().max(10_000)).max(50).default([]).describe('Current listing bullets.'),
  competitorBrands: z.array(z.string().trim().min(1).max(100)).max(50).default([])
    .describe('Third-party brand names or phrases to remove.'),
});

function phraseIndex(competitorBrands) {
  const byStart = new Map();
  const byEnd = new Map();
  for (const [phrases, reason] of [
    [competitorBrands, 'competitor_brand'],
    [PROMOTIONAL_TERMS, 'promotional_claim'],
  ]) {
    for (const phrase of phrases) {
      const terms = words(phrase);
      if (terms.length === 0) {
        throw new DomainError('INVALID_INPUT', 'Competitor brand names must contain letters or numbers.');
      }
      const entry = { terms, reason };
      for (const [index, key] of [[byStart, terms[0]], [byEnd, terms.at(-1)]]) {
        const matches = index.get(key) ?? [];
        matches.push(entry);
        index.set(key, matches);
      }
    }
  }
  for (const index of [byStart, byEnd]) {
    for (const matches of index.values()) matches.sort((a, b) => b.terms.length - a.terms.length);
  }
  return { byStart, byEnd };
}

export function optimizeAmazonBackendKeywords({ keywords, title = '', bullets = [], competitorBrands = [] }) {
  const sources = Array.isArray(keywords) ? keywords : [keywords];
  const text = sources.join(' ');
  requireByteLimit(text, 'Keywords', 100_000);
  if (!text.trim()) {
    throw new DomainError('INVALID_INPUT', 'Provide at least one candidate keyword.');
  }

  const existing = new Set(words([title, ...bullets].join(' ')));
  const blocked = phraseIndex(competitorBrands);
  const droppedComplianceTerms = [];
  const droppedDuplicates = [];
  const overflowTerms = [];
  const unique = new Set();
  const accepted = [];
  let byteLength = 0;

  const tokens = words(text.normalize('NFKC').replace(/(?<![\p{L}\p{N}])#\s*1(?![\p{L}\p{N}])/gu, () => {
    droppedComplianceTerms.push({ term: '#1', reason: 'promotional_claim' });
    return ' ';
  }));
  for (let i = 0; i < tokens.length; i++) {
    const term = tokens[i];
    const match = blocked.byStart.get(term)?.find(({ terms }) =>
      terms.every((part, offset) => part === tokens[i + offset]));
    if (match) {
      droppedComplianceTerms.push({ term: match.terms.join(' '), reason: match.reason });
      i += match.terms.length - 1;
    } else if (/^b0[a-z0-9]{8}$/.test(term)) {
      droppedComplianceTerms.push({ term, reason: 'asin' });
    } else if (STOP_WORDS.has(term)) {
      continue;
    } else if (existing.has(term) || unique.has(term)) {
      droppedDuplicates.push(term);
    } else {
      // Removing duplicate, stop or overflow tokens can bring a restricted phrase together.
      const suffix = blocked.byEnd.get(term)?.find(({ terms }) => {
        const start = accepted.length - terms.length + 1;
        return start >= 0 && terms.slice(0, -1).every((part, offset) => part === accepted[start + offset]);
      });
      if (suffix) {
        droppedComplianceTerms.push({ term: suffix.terms.join(' '), reason: suffix.reason });
        continue;
      }
      unique.add(term);
      const addedBytes = utf8Bytes(term) + (accepted.length > 0 ? 1 : 0);
      if (byteLength + addedBytes > BYTE_LIMIT) {
        overflowTerms.push(term);
      } else {
        accepted.push(term);
        byteLength += addedBytes;
      }
    }
  }

  const optimizedSearchTerms = accepted.join(' ');
  return {
    optimizedSearchTerms,
    byteLength: utf8Bytes(optimizedSearchTerms),
    bytesRemaining: BYTE_LIMIT - byteLength,
    droppedDuplicates,
    droppedComplianceTerms,
    overflowTerms,
  };
}
