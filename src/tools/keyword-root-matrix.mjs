import { z } from 'zod/v4';
import { DomainError, STOP_WORDS, lexicalOrder, requireByteLimit, words } from '../lib/common.mjs';
import { MAX_CSV_ROWS, parseCsv } from '../lib/csv.mjs';
import { basisPoints } from '../lib/money.mjs';

const MAX_WEIGHT = 1_000_000_000;
const MAX_TOKENS = 100_000;
const TERM_COLUMNS = ['term', 'search term', 'search_term', 'customer search term', 'keyword', 'title'];

const term = z.string().trim().min(1).max(10_000);
export const keywordRootSchema = z.strictObject({
  terms: z.array(z.union([term, z.strictObject({
    term,
    weight: z.int().min(1).max(MAX_WEIGHT).default(1),
  })])).min(1).max(MAX_CSV_ROWS).optional().describe('Search phrases, PPC rows with optional weights, or competitor titles.'),
  csvText: z.string().optional().describe('CSV with term, search_term, keyword, or title and optional integer weight. Provide either terms or csvText.'),
  title: z.string().max(10_000).default('').describe('Current listing title.'),
  bullets: z.array(z.string().max(10_000)).max(50).default([]).describe('Current listing bullets.'),
  backendTerms: z.string().max(10_000).default('').describe('Current backend search terms.'),
  minFrequency: z.int().min(1).max(MAX_WEIGHT).default(2).describe('Minimum weighted occurrences to qualify as a gap.'),
  topN: z.int().min(1).max(100).default(25).describe('Maximum entries per n-gram band and in gapTerms.'),
});

function root(word) {
  if (/^[a-z]{3,}[^aeiou]ies$/.test(word)) return word.slice(0, -3) + 'y';
  if (/^[a-z]{2,}(?:ches|shes|sses|xes|zzes)$/.test(word)) return word.slice(0, -2);
  if (/^[a-z]{2,}[^suia]s$/.test(word)) return word.slice(0, -1);
  return word;
}

function roots(text) {
  return words(text).filter(word => !STOP_WORDS.has(word)).map(root);
}

function visitNgrams(tokens, visit) {
  for (let i = 0; i < tokens.length; i++) {
    let phrase = tokens[i];
    visit(0, phrase);
    for (let size = 1; size < 3 && i + size < tokens.length; size++) {
      phrase += ' ' + tokens[i + size];
      visit(size, phrase);
    }
  }
}

function csvTerms(csvText) {
  const { headers, rows } = parseCsv(csvText);
  const column = TERM_COLUMNS.find(header => headers.includes(header));
  if (!column) throw new DomainError('INVALID_CSV', 'CSV must have a search term, keyword, or title column.');
  return rows.map((row, index) => {
    const weightText = row.weight?.trim() || '1';
    const weight = Number(weightText);
    const term = row[column].trim();
    if (!term || !/^\d{1,10}$/.test(weightText) || weight < 1 || weight > MAX_WEIGHT) {
      throw new DomainError('INVALID_CSV', `CSV record ${index + 2}: provide a term and a positive integer weight up to ${MAX_WEIGHT}.`);
    }
    return { term, weight };
  });
}

const rank = (a, b) => b.frequency - a.frequency || b.rowCount - a.rowCount || lexicalOrder(a.term, b.term);
const percent = (numerator, denominator) => denominator === 0 ? 0 : Number(basisPoints(BigInt(numerator), BigInt(denominator)));

export function extractKeywordRootMatrix({
  terms, csvText, title = '', bullets = [], backendTerms = '', minFrequency = 2, topN = 25,
}) {
  if ((terms === undefined) === (csvText === undefined)) {
    throw new DomainError('INVALID_INPUT', 'Provide exactly one of terms and csvText.');
  }
  const rows = terms ?? csvTerms(csvText);
  if (terms) requireByteLimit(terms.map(entry => typeof entry === 'string' ? entry : entry.term).join('\n'), 'Terms');
  if (rows.length === 0) throw new DomainError('INVALID_INPUT', 'Provide at least one keyword row.');

  const perSize = [new Map(), new Map(), new Map()];
  let sourceTokens = 0;
  for (const [index, row] of rows.entries()) {
    const tokens = roots(typeof row === 'string' ? row : row.term);
    const weight = typeof row === 'string' ? 1 : row.weight ?? 1;
    sourceTokens += tokens.length;
    if (sourceTokens > MAX_TOKENS) {
      throw new DomainError('INPUT_TOO_LARGE', `Keyword dataset exceeds ${MAX_TOKENS} content tokens.`);
    }
    visitNgrams(tokens, (band, phrase) => {
      const current = perSize[band].get(phrase);
      if (!current) {
        perSize[band].set(phrase, { frequency: weight, rowCount: 1, lastRow: index });
      } else {
        current.frequency += weight;
        if (current.lastRow !== index) {
          current.rowCount++;
          current.lastRow = index;
        }
      }
    });
  }
  if (sourceTokens === 0) throw new DomainError('INVALID_INPUT', 'Keyword rows must contain at least one content token.');

  const indexed = [new Set(), new Set(), new Set()];
  const distinctRoots = new Set();
  let listingTokenCount = 0;
  for (const text of [title, ...bullets, backendTerms]) {
    const tokens = roots(text);
    listingTokenCount += tokens.length;
    tokens.forEach(token => distinctRoots.add(token));
    visitNgrams(tokens, (band, phrase) => indexed[band].add(phrase));
  }

  const ngrams = [];
  const coverage = [];
  const gaps = [];
  for (const [band, frequencies] of perSize.entries()) {
    let covered = 0;
    const entries = Array.from(frequencies, ([term, { frequency, rowCount }]) => {
      const inListing = indexed[band].has(term);
      if (inListing) covered++;
      return { term, n: band + 1, frequency, rowCount, inListing };
    }).sort(rank);

    ngrams.push({ n: band + 1, entries: entries.slice(0, topN) });
    coverage.push({
      n: band + 1, covered, total: frequencies.size,
      coverageBps: percent(covered, frequencies.size),
    });
    gaps.push(...entries.filter(entry => !entry.inListing && entry.frequency >= minFrequency).slice(0, topN));
  }

  return {
    rowCount: rows.length, sourceTokens, ngrams, coverage,
    gapTerms: gaps.sort(rank).slice(0, topN),
    listingTokenCount,
    keywordStuffingRatioBps: percent(listingTokenCount - distinctRoots.size, listingTokenCount),
  };
}
