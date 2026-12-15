import { z } from 'zod/v4';
import { DomainError, lexicalOrder } from '../lib/common.mjs';
import { basisPoints, divideRounded, exactJsonInteger, parseCents, parseFixed } from '../lib/money.mjs';

const decimal = z.union([z.number(), z.string().max(40)]);
const offer = z.strictObject({
  sku: z.string().trim().min(1).max(100),
  basePriceCents: decimal,
  shippingCents: decimal.default(0),
  couponCents: decimal.default(0),
  unit: z.enum(['oz', 'count', 'pack']),
  unitsPerPack: decimal.default(1),
  packCount: z.int().min(1).max(100_000).default(1),
  rating: decimal.optional(),
  reviewCount: z.int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  fulfillment: z.enum(['prime', 'platform_fulfilled', 'merchant_fulfilled', 'unknown']).default('unknown'),
});

export const competitorOfferSchema = z.strictObject({
  merchant: offer.describe('Merchant SKU and offer in integer cents. Quantity per pack allows up to three decimals and rating allows two.'),
  competitors: z.array(offer).min(1).max(20).describe('One to twenty distinct competitor SKUs in the same currency.'),
});

function normalizeOffer(input) {
  const { sku, unit, packCount = 1, rating, reviewCount, fulfillment = 'unknown' } = input;
  const base = parseCents(input.basePriceCents, `${sku} basePriceCents`);
  const shipping = parseCents(input.shippingCents ?? 0, `${sku} shippingCents`);
  const coupon = parseCents(input.couponCents ?? 0, `${sku} couponCents`);
  const totalQuantity = parseFixed(input.unitsPerPack ?? 1, 3, `${sku} unitsPerPack`) * BigInt(packCount);
  const ratingHundredths = rating === undefined ? null : Number(parseFixed(rating, 2, `${sku} rating`));

  if (coupon > base + shipping) throw new DomainError('INVALID_AMOUNT', `${sku}: coupon cannot exceed base price plus shipping.`);
  if (totalQuantity === 0n) throw new DomainError('INVALID_AMOUNT', `${sku}: unit quantity must be positive.`);
  if (ratingHundredths !== null && (ratingHundredths < 100 || ratingHundredths > 500)) {
    throw new DomainError('INVALID_AMOUNT', `${sku}: rating must be between 1 and 5.`);
  }

  return { sku, unit, packCount, totalQuantity, ratingHundredths, reviewCount: reviewCount ?? null,
    fulfillment, landed: base + shipping - coupon };
}

function unitComparison(a, b) {
  const gap = a.landed * b.totalQuantity - b.landed * a.totalQuantity;
  return gap < 0n ? -1 : gap > 0n ? 1 : 0;
}

function indexBps(row, reference) {
  if (!reference) return null;
  if (row.landed === 0n) return reference.landed === 0n ? 10_000 : null;
  return exactJsonInteger(basisPoints(reference.landed * row.totalQuantity, row.landed * reference.totalQuantity));
}

function offerResult(row, unitBenchmark) {
  return {
    sku: row.sku,
    landedPriceCents: exactJsonInteger(row.landed),
    unit: row.unit,
    packCount: row.packCount,
    quantityThousandths: exactJsonInteger(row.totalQuantity),
    unitPriceCents: exactJsonInteger(divideRounded(row.landed * 1_000n, row.totalQuantity)),
    unitPriceHundredthsOfCent: exactJsonInteger(divideRounded(row.landed * 100_000n, row.totalQuantity)),
    ratingHundredths: row.ratingHundredths,
    reviewCount: row.reviewCount,
    fulfillment: row.fulfillment,
    multipackValueIndexBps: indexBps(row, unitBenchmark),
  };
}

export function compareCompetitorOfferMatrix({ merchant, competitors }) {
  const own = normalizeOffer(merchant);
  const rivals = competitors.map(normalizeOffer);
  if (new Set([own.sku, ...rivals.map(row => row.sku)]).size !== rivals.length + 1) {
    throw new DomainError('INVALID_INPUT', 'Each merchant and competitor SKU must be distinct.');
  }

  const priceOrder = [...rivals].sort((a, b) => a.landed < b.landed ? -1 : a.landed > b.landed ? 1 : lexicalOrder(a.sku, b.sku));
  const cheapest = priceOrder[0];
  const cheaper = rivals.filter(row => row.landed < own.landed).length;
  const equal = rivals.filter(row => row.landed === own.landed).length;
  const gap = own.landed - cheapest.landed;
  const unitBenchmarks = new Map();
  for (const row of priceOrder) {
    const incumbent = unitBenchmarks.get(row.unit);
    if (!incumbent || unitComparison(row, incumbent) < 0) unitBenchmarks.set(row.unit, row);
  }

  const bestUnit = unitBenchmarks.get(own.unit);
  const unitRank = bestUnit ? unitComparison(own, bestUnit) : null;
  const valueLeader = unitRank !== null && unitRank <= 0;
  const differentiationLevers = [];
  if (gap > 0n) differentiationLevers.push({ code: 'LANDED_PRICE_PREMIUM', benchmarkSku: cheapest.sku, guidance: 'Review the delivered price and make any verified premium features easy to compare.' });
  if (unitRank === 1) differentiationLevers.push({ code: 'UNIT_PRICE_PREMIUM', benchmarkSku: bestUnit.sku, guidance: 'Compare the pack quantity and consider a lower cost per comparable unit.' });
  if (valueLeader) differentiationLevers.push({ code: 'UNIT_VALUE_LEADER', benchmarkSku: bestUnit.sku, guidance: 'Display the pack size and comparable price per unit prominently.' });
  if (own.fulfillment !== 'prime' && rivals.some(row => row.fulfillment === 'prime')) {
    differentiationLevers.push({ code: 'PRIME_GAP', guidance: 'Make the actual fulfillment method and estimated delivery date easy to find.' });
  }
  if (own.ratingHundredths !== null && rivals.some(row => row.ratingHundredths > own.ratingHundredths)) {
    differentiationLevers.push({ code: 'RATING_GAP', guidance: 'Investigate recurring complaints in existing customer feedback.' });
  }
  if (own.reviewCount !== null && rivals.some(row => row.reviewCount > own.reviewCount)) {
    differentiationLevers.push({ code: 'REVIEW_COUNT_GAP', guidance: 'Use the marketplace’s permitted review request process to collect more customer feedback.' });
  }

  return {
    merchant: offerResult(own, bestUnit),
    competitors: priceOrder.map(row => offerResult(row, unitBenchmarks.get(row.unit))),
    competitorCount: rivals.length,
    lowestLandedPriceSku: cheapest.sku,
    comparableUnitCompetitorCount: rivals.filter(row => row.unit === own.unit).length,
    lowestUnitPriceSku: bestUnit?.sku ?? null,
    pricePercentileBps: Number(basisPoints(BigInt(cheaper * 2 + equal), BigInt(rivals.length * 2))),
    landedPriceGapCents: exactJsonInteger(gap),
    landedPriceGapBps: cheapest.landed === 0n ? null : exactJsonInteger(basisPoints(gap, cheapest.landed)),
    valueLeader,
    valueLeaderBadge: valueLeader ? (unitRank === 0 ? 'shared_value_leader' : 'value_leader') : null,
    differentiationLevers,
  };
}
