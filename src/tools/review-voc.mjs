import { z } from 'zod/v4';
import { DomainError, lexicalOrder } from '../lib/common.mjs';
import { parseCsv } from '../lib/csv.mjs';
import { basisPoints } from '../lib/money.mjs';

export const reviewVocSchema = z.strictObject({
  csvText: z.string().describe('Review CSV with rating, title and body, plus optional verified_purchase and variant.'),
});

const COMPLAINTS = [
  {
    id: 'sizing_fit',
    pattern: /\b(?:too (?:small|large|big|tight|loose|short|long)|runs? (?:small|large|big)|(?:did not|does not|didn['’]t|doesn['’]t) fit|wrong size|poor fit|size chart.{0,20}(?:wrong|off))\b/iu,
    recommendation: 'Add actual dimensions or measurements and explain how to choose a size or check fit.',
  },
  {
    id: 'packaging_damage',
    pattern: /\b(?:arrived (?:broken|damaged)|damaged|dent(?:ed|s)?|crushed|torn (?:box|package)|poor packaging|leaked)\b/iu,
    recommendation: 'Describe protective packaging where confirmed and explain how to report damage on arrival.',
  },
  {
    id: 'battery_durability',
    pattern: /\b(?:battery.{0,30}(?:died|dead|drains?|short|doesn['’]t last)|(?:won['’]t|doesn['’]t|wouldn['’]t) charge|broke|fell apart|stopped working|flimsy|wore out)\b/iu,
    recommendation: 'Publish tested battery or durability expectations where applicable and explain care or warranty coverage.',
  },
  {
    id: 'instructions_setup',
    pattern: /\b(?:(?:unclear|confusing|missing|no) instructions|instructions.{0,20}(?:unclear|confusing|missing)|hard to (?:set up|assemble|install)|difficult (?:setup|assembly|installation))\b/iu,
    recommendation: 'Add a quick-start FAQ with the required setup steps, tools, and troubleshooting information.',
  },
  {
    id: 'shipping_missing_parts',
    pattern: /\b(?:arrived late|late delivery|slow shipping|(?:missing|omitted) (?:parts?|pieces?|screws?|accessories)|(?:part|screw|accessory) was missing|incomplete (?:order|kit))\b/iu,
    recommendation: 'List what comes in the box and explain how to check delivery or request a missing part.',
  },
  {
    id: 'price_value',
    pattern: /\b(?:overpriced|too expensive|poor value|not worth|waste of money)\b/iu,
    recommendation: 'Clarify what the price includes and describe verifiable features that help shoppers assess value.',
  },
];

const DELIGHTS = [
  { id: 'sizing_fit', pattern: /\b(?:fits? perfectly|perfect fit|true to size)\b/iu, recommendation: 'Make verified fit and sizing information easy to find.' },
  { id: 'packaging_damage', pattern: /\b(?:well[ -]packed|great packaging|packaged well|arrived intact)\b/iu, recommendation: 'Describe confirmed protective packaging details.' },
  { id: 'battery_durability', pattern: /\b(?:long battery life|sturdy|durable|well[ -]built)\b/iu, recommendation: 'Highlight measured battery life or substantiated build features mentioned in positive reviews.' },
  { id: 'instructions_setup', pattern: /\b(?:easy to (?:set up|assemble|install)|easy (?:setup|assembly|installation)|clear instructions)\b/iu, recommendation: 'Show actual setup steps or included instructions.' },
  { id: 'shipping_missing_parts', pattern: /\b(?:fast (?:shipping|delivery)|arrived early|all parts included)\b/iu, recommendation: 'Make the package contents or current delivery options easy to find.' },
  { id: 'price_value', pattern: /\b(?:great value|good value|worth (?:the money|every penny)|fair price)\b/iu, recommendation: 'Clarify which features and quantities are included at the stated price.' },
];

const YES = new Set(['yes', 'true', '1', 'y']);
const NO = new Set(['no', 'false', '0', 'n']);
const rate = (count, total) => Number(basisPoints(BigInt(count), BigInt(total)));

function collectDrivers(rules, text, record, drivers) {
  let found = false;
  for (const { id, pattern } of rules) {
    const match = pattern.exec(text);
    if (!match || /\b(?:not|never|no|isn['’]t|wasn['’]t|weren['’]t)\s+$/iu.test(text.slice(Math.max(0, match.index - 14), match.index))) continue;
    found = true;
    const entry = drivers.get(id) ?? { count: 0, evidenceRecords: [] };
    entry.count++;
    if (entry.evidenceRecords.length < 5) entry.evidenceRecords.push(record);
    drivers.set(id, entry);
  }
  return found;
}

function driverResults(drivers, total) {
  return Array.from(drivers, ([id, data]) => ({ id, ...data, incidenceBps: rate(data.count, total) }))
    .sort((a, b) => b.count - a.count || lexicalOrder(a.id, b.id));
}

export function mineReviewVocCsv({ csvText }) {
  const { headers, rows } = parseCsv(csvText);
  if (rows.length === 0 || ['rating', 'title', 'body'].some(header => !headers.includes(header))) {
    throw new DomainError('INVALID_CSV', 'Provide at least one review and rating, title, and body headers.');
  }

  const stars = [0, 0, 0, 0, 0];
  const complaints = new Map();
  const delights = new Map();
  const variants = new Map();
  let defectReviewCount = 0;
  let verifiedPurchaseCount = 0;
  let knownVerificationCount = 0;
  for (const [index, row] of rows.entries()) {
    const record = index + 2;
    const rating = row.rating.trim();
    const verified = row.verified_purchase?.trim().toLowerCase();
    if (!/^[1-5]$/.test(rating)) throw new DomainError('INVALID_REVIEW', `CSV record ${record}: rating must be an integer from 1 to 5.`);
    if (verified) {
      if (!YES.has(verified) && !NO.has(verified)) {
        throw new DomainError('INVALID_REVIEW', `CSV record ${record}: invalid verified_purchase value.`);
      }
      knownVerificationCount++;
      if (YES.has(verified)) verifiedPurchaseCount++;
    }

    stars[Number(rating) - 1]++;
    const text = [row.title, row.body].join('\n').normalize('NFKC');
    const isDefect = Number(rating) <= 3 && collectDrivers(COMPLAINTS, text, record, complaints);
    if (isDefect) defectReviewCount++;
    if (Number(rating) >= 4) collectDrivers(DELIGHTS, text, record, delights);

    const variant = row.variant?.trim();
    if (variant) {
      const detail = variants.get(variant) ?? { reviewCount: 0, defectReviewCount: 0 };
      detail.reviewCount++;
      if (isDefect) detail.defectReviewCount++;
      variants.set(variant, detail);
    }
  }

  const complaintDrivers = driverResults(complaints, rows.length);
  const delightDrivers = driverResults(delights, rows.length);
  const recommendations = [
    ...complaintDrivers.map(driver => ({
      type: 'faq', driver: driver.id, evidenceRecords: driver.evidenceRecords,
      guidance: COMPLAINTS.find(rule => rule.id === driver.id).recommendation,
    })),
    ...delightDrivers.map(driver => ({
      type: 'listing_copy', driver: driver.id, evidenceRecords: driver.evidenceRecords,
      guidance: DELIGHTS.find(rule => rule.id === driver.id).recommendation,
    })),
  ];

  return {
    reviewCount: rows.length,
    verifiedPurchaseCount,
    knownVerificationCount,
    starDistribution: stars.map((count, index) => ({ rating: index + 1, count, incidenceBps: rate(count, rows.length) })),
    defectReviewCount,
    defectIncidenceBps: rate(defectReviewCount, rows.length),
    complaintDrivers,
    delightDrivers,
    variants: Array.from(variants, ([variant, detail]) => ({
      variant, ...detail, defectIncidenceBps: rate(detail.defectReviewCount, detail.reviewCount),
    })).sort((a, b) => b.reviewCount - a.reviewCount || lexicalOrder(a.variant, b.variant)),
    recommendations,
  };
}
