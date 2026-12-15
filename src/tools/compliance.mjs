import { z } from 'zod/v4';
import { DomainError, characterCount } from '../lib/common.mjs';

const MARKETPLACES = {
  amazon: { title: 200, bullet: 500 },
  walmart: { title: 200, bullet: 500 },
  etsy: { title: 140 },
  tiktok_shop: { title: 255 },
  ebay: { title: 80 },
};
const penalties = { critical: 35, high: 20, medium: 10, low: 5 };

export const complianceSchema = z.strictObject({
  marketplace: z.enum(Object.keys(MARKETPLACES)).describe('Marketplace to screen.'),
  title: z.string().min(1).max(20_000).describe('Listing title.'),
  bullets: z.array(z.string().max(20_000)).max(20).default([]).describe('Listing bullet text.'),
  description: z.string().max(100_000).default('').describe('Listing description.'),
  category: z.string().trim().min(1).max(100).optional().describe('Optional category label.'),
  categoryLimits: z.strictObject({
    title: z.int().min(1).max(20_000).optional(),
    bullet: z.int().min(1).max(20_000).optional(),
  }).optional().describe('Optional category title and per-bullet caps. Lower limits take precedence.'),
  epaRegistrationNumber: z.string().trim().regex(/^\d{1,8}-\d{1,8}(?:-\d{1,8})?$/).optional()
    .describe('EPA registration number supplied by the merchant, when applicable.'),
});

const RULES = [
  {
    code: 'FDA_DISEASE_CLAIM', category: 'medical', severity: 'critical',
    pattern: /\b(?:clinically proven to cure|cures?|treats|prevents (?:cancer|disease|diabetes|infection|flu|eczema|arthritis|asthma)|reverses (?:diabetes|cancer))\b/iu,
    guidance: 'Describe the product and its substantiated features without disease-treatment or prevention claims.',
  },
  {
    code: 'EPA_PESTICIDE_CLAIM', category: 'pesticide', severity: 'high',
    pattern: /\b(?:anti[\s-]?bacterial|anti[\s-]?microbial|kills?\s+99(?:[.,]9{1,3})?\s*%\s+(?:of\s+)?(?:germs|bacteria|viruses)|(?:mold|mould)[\s-]?resistant|disinfects?|sanitizes?)\b/iu,
    guidance: 'Describe material or cleaning instructions. Use a pesticide claim only when supported by the applicable registration and approved labeling.',
  },
  {
    code: 'IP_COUNTERFEIT_CLAIM', category: 'intellectual_property', severity: 'critical',
    pattern: /\b(?:counterfeit|replica|knock[ -]?off|fake designer|(?:unauthorized|unlicensed) copy|[1-9]:1 copy)\b/iu,
    guidance: 'Confirm the product is authentic and the branding is authorized, then describe the product accurately.',
  },
  {
    code: 'PROMOTIONAL_CLAIM', category: 'promotional', severity: 'high',
    pattern: /(?:#\s*1\b(?:\s+(?:best[ -]?seller|rated))?|\b(?:best[ -]?seller|best in class|cheapest|free[ -]+shipping|guaranteed|limited[ -]time|lowest price)\b)/iu,
    guidance: 'Replace rankings and promotional claims with verifiable product attributes. Use the marketplace promotion fields for offer details.',
  },
];

const TITLE_RULES = [
  {
    code: 'TITLE_HTML', category: 'format', severity: 'high',
    pattern: /<(?:\/?[a-z]|!|\?)|&lt;(?:\/?[a-z]|!|\?)/iu,
    guidance: 'Write the title as plain text.',
  },
  {
    code: 'TITLE_PROHIBITED_SYMBOL', category: 'format', severity: 'medium',
    pattern: /[!$?_{}^¬¦~<>★☆✓✔©®™]/u,
    guidance: 'Remove decorative or restricted symbols from the title.',
  },
  {
    code: 'TITLE_ALL_CAPS', category: 'format', severity: 'medium',
    guidance: 'Use conventional capitalization and retain only necessary acronyms.',
  },
];

function allCaps(title) {
  const letters = title.match(/[\p{Lu}\p{Ll}]/gu) ?? [];
  const uppercase = letters.filter(letter => /\p{Lu}/u.test(letter)).length;
  return letters.length >= 6 && uppercase * 10 >= letters.length * 9;
}

function lengthFinding(findings, text, field, limit) {
  if (limit === undefined) return;
  const actualLength = characterCount(text);
  if (actualLength > limit) {
    findings.push({
      code: 'FIELD_LENGTH_EXCEEDED', category: 'length', severity: 'high', field,
      actualLength, limit, guidance: `Shorten this field to ${limit} characters or fewer.`,
    });
  }
}

export function auditMarketplaceCompliance({
  marketplace, title, bullets = [], description = '', category, categoryLimits = {}, epaRegistrationNumber,
}) {
  if (!title.trim()) throw new DomainError('INVALID_INPUT', 'Title must contain visible text.');
  const preset = MARKETPLACES[marketplace];
  const limits = {};
  for (const field of ['title', 'bullet']) {
    const limit = Math.min(preset[field] ?? Infinity, categoryLimits[field] ?? Infinity);
    if (Number.isFinite(limit)) limits[field] = limit;
  }
  const fields = [['title', title], ...bullets.map((bullet, i) => [`bullets[${i}]`, bullet]), ['description', description]];
  const findings = [];
  for (const [field, text] of fields) {
    const rules = field === 'title' ? [...RULES, ...TITLE_RULES] : RULES;
    for (const { code, category: type, severity, pattern, guidance } of rules) {
      if (code === 'EPA_PESTICIDE_CLAIM' && epaRegistrationNumber) continue;
      const match = pattern ? pattern.exec(text) : (allCaps(text) ? [text] : null);
      if (match) {
        findings.push({ code, category: type, severity, field, matchedText: match[0], offset: match.index ?? 0, guidance });
      }
    }
    lengthFinding(findings, text, field, field === 'title' ? limits.title : field.startsWith('bullets[') ? limits.bullet : undefined);
  }

  const complianceScore = Math.max(0, 100 - findings.reduce((total, finding) => total + penalties[finding.severity], 0));
  let suppressionRisk = 'low';
  if (findings.some(finding => finding.severity === 'critical') || complianceScore < 40) suppressionRisk = 'critical';
  else if (findings.some(finding => finding.severity === 'high') || complianceScore < 70) suppressionRisk = 'high';
  else if (findings.length > 0) suppressionRisk = 'medium';
  return { marketplace, ...(category ? { category } : {}), limits, complianceScore, suppressionRisk, findings };
}
