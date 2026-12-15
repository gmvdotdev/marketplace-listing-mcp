import assert from 'node:assert/strict';
import test from 'node:test';
import { mineReviewVocCsv as mine } from '../src/tools/review-voc.mjs';
import { validateAplusListingSpecs as validate } from '../src/tools/aplus-specs.mjs';
import { compareCompetitorOfferMatrix as compare } from '../src/tools/competitor-offers.mjs';

test('review incidence counts unique affected reviews and retains record evidence without quoting', () => {
  const result = mine({ csvText: 'rating,title,body,verified_purchase,variant\n1,Too small,"Unique customer wording. Arrived damaged, missing parts.",yes,Blue\n5,Great value,Easy to assemble,true,Red\n4,Fine,Fine,,Blue' });
  assert.equal(result.defectReviewCount, 1);
  assert.equal(result.defectIncidenceBps, 3333);
  assert.equal(result.verifiedPurchaseCount, 2);
  assert.deepEqual(result.starDistribution.map(star => star.count), [1, 0, 0, 1, 1]);
  assert.deepEqual(result.complaintDrivers.map(row => row.id), ['packaging_damage', 'shipping_missing_parts', 'sizing_fit']);
  assert.deepEqual(result.delightDrivers.map(row => row.id), ['instructions_setup', 'price_value']);
  assert.deepEqual(result.recommendations.map(row => row.evidenceRecords), [[2], [2], [2], [3], [3]]);
  assert.equal(result.variants[0].defectIncidenceBps, 5000);
  assert.doesNotMatch(JSON.stringify(result), /Unique customer wording|Arrived damaged/u);
});

test('review drivers use the relevant star band and ignore simple negations', () => {
  const result = mine({ csvText: 'rating,title,body\n2,Review,Not overpriced.\n5,Review,Not sturdy.\n3,Review,Confusing instructions and battery died.\n4,Review,True to size.' });
  assert.deepEqual(result.complaintDrivers.map(row => row.id), ['battery_durability', 'instructions_setup']);
  assert.deepEqual(result.delightDrivers.map(row => row.id), ['sizing_fit']);
  assert.equal(result.defectIncidenceBps, 2500);
});

test('star-only reviews yield no inferred complaints, quotes or recommendations', () => {
  const result = mine({ csvText: 'rating,title,body\n1,,\n5,,' });
  assert.deepEqual(result.recommendations, []);
  assert.deepEqual(result.complaintDrivers, []);
  assert.deepEqual(result.delightDrivers, []);
  assert.equal(result.defectIncidenceBps, 0);
});

test('review CSV rejects invalid ratings, unsafe headers and unknown verification values', () => {
  assert.throws(() => mine({ csvText: 'rating,title,body\n4.5,Great,Works' }), { code: 'INVALID_REVIEW' });
  assert.throws(() => mine({ csvText: 'rating,title,body,__proto__\n5,a,b,c' }), { code: 'INVALID_CSV' });
  assert.throws(() => mine({ csvText: 'rating,title,body,verified_purchase\n5,a,b,maybe' }), { code: 'INVALID_REVIEW' });
});

const dimensions = (width, height) => ({ width, height });
const modules = [
  { type: 'standard_company_logo', desktop: dimensions(600, 180) },
  { type: 'standard_image_header', desktop: dimensions(970, 600) },
  { type: 'standard_single_side_image', desktop: dimensions(300, 300) },
  { type: 'standard_four_image_text', desktop: dimensions(220, 220) },
  { type: 'standard_comparison_chart', desktop: dimensions(150, 300) },
  { type: 'premium_full_image', desktop: dimensions(1464, 600), mobile: dimensions(600, 450) },
];

test('all seven specified A+ assets pass exactly at their required dimensions', () => {
  const result = validate({ modules });
  assert.equal(result.passed, true);
  assert.equal(result.checks.filter(check => check.code === 'MODULE_DIMENSIONS').length, 7);
  assert.deepEqual(result.remediations, []);
});

test('A+ rejects an off-by-one dimension and identifies missing premium mobile separately', () => {
  const result = validate({
    modules: [modules[0], { type: 'premium_full_image', desktop: dimensions(1464, 599) }],
  });
  assert.equal(result.passed, false);
  assert.deepEqual(result.checks.filter(check => !check.passed).map(({ field, actual, expected }) => ({ field, actual, expected })), [
    { field: 'modules[1].desktop', actual: { width: 1464, height: 599 }, expected: { width: 1464, height: 600 } },
    { field: 'modules[1].mobile', actual: null, expected: { width: 600, height: 450 } },
  ]);
});

test('main image checks numeric zoom boundaries, white background and aspect ratio', () => {
  const image = (width, height, whiteBackground = true) => validate({ mainImage: { width, height, whiteBackground } });
  assert.equal(image(999, 500).mainImage.zoomEligible, false);
  const eligible = image(1000, 500);
  assert.equal(eligible.passed, true);
  assert.equal(eligible.mainImage.optimalResolution, false);
  assert.equal(image(800, 1600).mainImage.optimalResolution, true);
  assert.deepEqual(image(1600, 799, false).remediations.map(remedy => remedy.code), [
    'MAIN_IMAGE_WHITE_BACKGROUND', 'MAIN_IMAGE_ASPECT_RATIO',
  ]);
});

test('alt text counts Unicode characters and flags repeated search terms', () => {
  const result = altText => validate({ mainImage: { width: 1600, height: 1600, whiteBackground: true, altText } });
  assert.equal(result('🫖'.repeat(100)).passed, true);
  assert.equal(result('🫖'.repeat(101)).remediations[0].code, 'ALT_TEXT_LENGTH');
  assert.equal(result('tea kettle tea kettle tea kettle').remediations[0].code, 'ALT_TEXT_STUFFING');
  assert.equal(result('A kettle seen from the side with a cup below').passed, true);
  assert.throws(() => validate({}), { code: 'INVALID_INPUT' });
});

const offer = (sku, basePriceCents, options = {}) => ({ sku, basePriceCents, unit: 'count', ...options });

test('offer comparison computes shipping and coupon, unit value, percentile, and relevant levers', () => {
  const result = compare({
    merchant: offer('M', 1200, { shippingCents: 100, couponCents: 200, packCount: 3, rating: '4.25', reviewCount: 10 }),
    competitors: [offer('C1', 1000, { packCount: 2, fulfillment: 'prime', rating: '4.50', reviewCount: 50 }), offer('C2', 1300)],
  });
  assert.equal(result.merchant.landedPriceCents, 1100);
  assert.equal(result.merchant.unitPriceHundredthsOfCent, 36667);
  assert.equal(result.merchant.multipackValueIndexBps, 13636);
  assert.equal(result.pricePercentileBps, 5000);
  assert.equal(result.landedPriceGapBps, 1000);
  assert.equal(result.valueLeaderBadge, 'value_leader');
  assert.deepEqual(result.differentiationLevers.map(lever => lever.code), [
    'LANDED_PRICE_PREMIUM', 'UNIT_VALUE_LEADER', 'PRIME_GAP', 'RATING_GAP', 'REVIEW_COUNT_GAP',
  ]);
});

test('offer pricing preserves cents beyond Number.MAX_SAFE_INTEGER end to end', () => {
  const result = compare({
    merchant: offer('M', '9007199254740993', { shippingCents: '19', couponCents: '10' }),
    competitors: [offer('C', '9007199254740999')],
  });
  assert.equal(result.merchant.landedPriceCents, '9007199254741002');
  assert.equal(result.landedPriceGapCents, 3);
  assert.equal(result.pricePercentileBps, 10000);
  assert.equal(result.valueLeader, false);
});

test('exact rational unit price breaks rounded ties and ignores other units', () => {
  const result = compare({
    merchant: offer('M', 100, { packCount: 3 }),
    competitors: [offer('C', 133, { packCount: 4 }), offer('C-oz', 1, { unit: 'oz' })],
  });
  assert.equal(result.merchant.unitPriceCents, 33);
  assert.equal(result.competitors[1].unitPriceCents, 33);
  assert.equal(result.lowestLandedPriceSku, 'C-oz');
  assert.equal(result.lowestUnitPriceSku, 'C');
  assert.equal(result.valueLeader, false);
  assert.equal(result.comparableUnitCompetitorCount, 1);
});

test('ties and a zero benchmark have defined percentiles and no undefined arithmetic', () => {
  const result = compare({ merchant: offer('M', 0), competitors: [offer('C1', 0), offer('C2', 100), offer('C3', 0)] });
  assert.equal(result.pricePercentileBps, 3333);
  assert.equal(result.landedPriceGapBps, null);
  assert.equal(result.valueLeaderBadge, 'shared_value_leader');
  assert.equal(result.merchant.multipackValueIndexBps, 10000);
});

test('offer rejects excessive coupons, duplicate SKUs, zero quantity and out-of-range ratings', () => {
  for (const [merchant, competitor, code] of [
    [offer('M', 10, { couponCents: 11 }), offer('C', 10), 'INVALID_AMOUNT'],
    [offer('M', 10), offer('M', 10), 'INVALID_INPUT'],
    [offer('M', 10, { unitsPerPack: 0 }), offer('C', 10), 'INVALID_AMOUNT'],
    [offer('M', 10, { rating: '5.01' }), offer('C', 10), 'INVALID_AMOUNT'],
  ]) assert.throws(() => compare({ merchant, competitors: [competitor] }), { code });
});
