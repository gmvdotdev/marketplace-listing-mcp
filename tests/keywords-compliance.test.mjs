import assert from 'node:assert/strict';
import test from 'node:test';
import { optimizeAmazonBackendKeywords as optimize } from '../src/tools/backend-keywords.mjs';
import { auditMarketplaceCompliance as audit } from '../src/tools/compliance.mjs';
import { extractKeywordRootMatrix as analyze } from '../src/tools/keyword-root-matrix.mjs';

test('backend terms can reach exactly 249 bytes with accented and CJK tokens', () => {
  const term = '茶'.repeat(82);
  const result = optimize({ keywords: [term, 'é', '余', 'x'] });
  assert.equal(result.optimizedSearchTerms, `${term} é`);
  assert.equal(Buffer.byteLength(result.optimizedSearchTerms), 249);
  assert.equal(result.byteLength, 249);
  assert.equal(result.bytesRemaining, 0);
  assert.deepEqual(result.overflowTerms, ['余', 'x']);
});

test('backend overflow does not prevent later shorter keywords from fitting', () => {
  const result = optimize({ keywords: ['茶'.repeat(84), 'é', '茶'] });
  assert.equal(result.optimizedSearchTerms, 'é 茶');
  assert.equal(result.byteLength, 6);
  assert.equal(result.overflowTerms.length, 1);
});

test('backend cleaning removes normalized duplicates, stop words and listing terms', () => {
  const result = optimize({
    keywords: 'CAFÉ, CAFE\u0301 coffee! and GIFT, Gift with 三',
    title: 'Café kit', bullets: ['Fresh coffee'],
  });
  assert.equal(result.optimizedSearchTerms, 'gift 三');
  assert.deepEqual(result.droppedDuplicates, ['café', 'café', 'coffee', 'gift']);
});

test('backend compliance recognizes entire brand phrases, promos and ASINs', () => {
  const result = optimize({
    keywords: ['Acme, Labs! acmeproof', 'B012345678 out', 'best, cheapest; FREE shipping guaranteed tasting'],
    competitorBrands: ['Acme Labs'],
  });
  assert.equal(result.optimizedSearchTerms, 'acmeproof out tasting');
  assert.deepEqual(result.droppedComplianceTerms, [
    { term: 'acme labs', reason: 'competitor_brand' },
    { term: 'b012345678', reason: 'asin' },
    { term: 'best', reason: 'promotional_claim' },
    { term: 'cheapest', reason: 'promotional_claim' },
    { term: 'free shipping', reason: 'promotional_claim' },
    { term: 'guaranteed', reason: 'promotional_claim' },
  ]);
});

test('keyword cleaning cannot introduce a restricted phrase across inputs or removed terms', () => {
  assert.deepEqual(optimize({ keywords: ['#1 BEST SELLER', 'free', 'shipping', 'tea'] }).droppedComplianceTerms, [
    { term: '#1', reason: 'promotional_claim' },
    { term: 'best seller', reason: 'promotional_claim' },
    { term: 'free shipping', reason: 'promotional_claim' },
  ]);
  const result = optimize({ keywords: ['free the shipping', 'Acme with Labs'], competitorBrands: ['Acme Labs'] });
  assert.equal(result.optimizedSearchTerms, 'free acme');
  assert.deepEqual(result.droppedComplianceTerms, [
    { term: 'free shipping', reason: 'promotional_claim' },
    { term: 'acme labs', reason: 'competitor_brand' },
  ]);
});

test('FDA and EPA findings preserve the triggering field, original text and offset', () => {
  const result = audit({
    marketplace: 'amazon', title: 'Steel bottle',
    bullets: ['It prevents cancer.', 'Coating kills 99.9% of germs.'],
    description: 'Clinically proven to cure this.',
  });
  assert.equal(result.suppressionRisk, 'critical');
  assert.equal(result.complianceScore, 10);
  assert.deepEqual(result.findings.map(({ code, field, matchedText, offset }) => ({ code, field, matchedText, offset })), [
    { code: 'FDA_DISEASE_CLAIM', field: 'bullets[0]', matchedText: 'prevents cancer', offset: 3 },
    { code: 'EPA_PESTICIDE_CLAIM', field: 'bullets[1]', matchedText: 'kills 99.9% of germs', offset: 8 },
    { code: 'FDA_DISEASE_CLAIM', field: 'description', matchedText: 'Clinically proven to cure', offset: 0 },
  ]);
});

test('pesticide rules include antimicrobial and mold-resistant and honor a declared registration', () => {
  for (const phrase of ['antibacterial', 'antimicrobial', 'mold-resistant']) {
    const input = { marketplace: 'walmart', title: `Mat with ${phrase} coating` };
    assert.equal(audit(input).findings[0].code, 'EPA_PESTICIDE_CLAIM');
    assert.equal(audit({ ...input, epaRegistrationNumber: '12345-67' }).complianceScore, 100);
  }
});

test('title screening finds promotion, counterfeit, HTML, symbols and capital spam', () => {
  const result = audit({ marketplace: 'ebay', title: '<B> #1 BEST SELLER REPLICA ★ FREE SHIPPING' });
  assert.deepEqual(result.findings.map(finding => finding.code), [
    'IP_COUNTERFEIT_CLAIM', 'PROMOTIONAL_CLAIM', 'TITLE_HTML', 'TITLE_PROHIBITED_SYMBOL', 'TITLE_ALL_CAPS',
  ]);
  assert.equal(result.complianceScore, 5);
});

test('Amazon limits count code points and apply tighter category limits', () => {
  const title = '🫖'.repeat(200);
  const bullets = ['x'.repeat(500)];
  assert.deepEqual(audit({ marketplace: 'amazon', title, bullets }).findings, []);
  const tight = audit({ marketplace: 'amazon', title, bullets, category: 'Example', categoryLimits: { title: 199, bullet: 499 } });
  assert.deepEqual(tight.findings.map(({ field, actualLength, limit }) => [field, actualLength, limit]), [
    ['title', 200, 199], ['bullets[0]', 500, 499],
  ]);
  assert.equal(audit({ marketplace: 'etsy', title: 'x'.repeat(141) }).findings[0].limit, 140);
  assert.equal(audit({ marketplace: 'tiktok_shop', title: 'Steel bottle' }).suppressionRisk, 'low');
});

test('keyword matrix folds plurals, weights counts and measures phrase coverage and repetition', () => {
  const result = analyze({
    terms: [{ term: 'steel tea cups', weight: 3 }, 'steel tea cup', 'ceramic cups'],
    title: 'Steel tea cup',
    bullets: ['Cup'],
  });
  assert.deepEqual(result.ngrams[0].entries[0], { term: 'cup', n: 1, frequency: 5, rowCount: 3, inListing: true });
  assert.deepEqual(result.ngrams[2].entries[0], { term: 'steel tea cup', n: 3, frequency: 4, rowCount: 2, inListing: true });
  assert.deepEqual(result.coverage, [
    { n: 1, covered: 3, total: 4, coverageBps: 7500 },
    { n: 2, covered: 2, total: 3, coverageBps: 6667 },
    { n: 3, covered: 1, total: 1, coverageBps: 10000 },
  ]);
  assert.equal(result.keywordStuffingRatioBps, 2500);
});

test('keyword matrix counts repeated occurrences separately from supporting records', () => {
  const result = analyze({ terms: ['cup cup cup', 'tea cup'], title: 'Tea', backendTerms: 'cup' });
  assert.deepEqual(result.ngrams[0].entries[0], { term: 'cup', n: 1, frequency: 4, rowCount: 2, inListing: true });
  assert.deepEqual(result.gapTerms, [{ term: 'cup cup', n: 2, frequency: 2, rowCount: 1, inListing: false }]);
  assert.equal(result.ngrams[1].entries.find(row => row.term === 'tea cup').inListing, false);
});

test('keyword matrix CSV handles PPC headers, weights and deterministic tie ordering', () => {
  const result = analyze({ csvText: 'Customer Search Term,weight\nPear,2\nApple,2', topN: 1 });
  assert.equal(result.gapTerms[0].term, 'apple');
  assert.equal(result.gapTerms.length, 1);
  assert.equal(result.coverage[0].total, 2);
});

test('keyword matrix rejects incompatible inputs, absent rows, all stop words and invalid CSV weights', () => {
  const cases = [
    [{}, 'INVALID_INPUT'],
    [{ terms: ['tea'], csvText: 'term\ntea' }, 'INVALID_INPUT'],
    [{ terms: ['and the'] }, 'INVALID_INPUT'],
    [{ csvText: 'term' }, 'INVALID_INPUT'],
    [{ csvText: 'term,weight\ntea,1.2' }, 'INVALID_CSV'],
  ];
  for (const [input, code] of cases) assert.throws(() => analyze(input), { code });
});
