import assert from 'node:assert/strict';
import test from 'node:test';
import { characterCount, toolError, toolResult, DomainError, utf8Bytes } from '../src/lib/common.mjs';
import { parseCsv } from '../src/lib/csv.mjs';
import { basisPoints, divideRounded, exactJsonInteger, parseCents, parseFixed } from '../src/lib/money.mjs';

test('UTF-8 bytes differ from the Unicode character count', () => {
  assert.equal(utf8Bytes('é茶😀'), 9);
  assert.equal(characterCount('é茶😀'), 3);
});

test('structured results and domain errors mirror their text payloads', () => {
  assert.equal(toolResult({ metric: 7 }).isError, undefined);
  const result = toolError(new DomainError('INVALID_INPUT', 'A value is required.'));
  assert.equal(result.isError, true);
  assert.deepEqual(result.structuredContent, { error: { code: 'INVALID_INPUT', message: 'A value is required.' } });
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.equal(toolError(new Error('internal detail')).content[0].text.includes('internal detail'), false);
});

test('CSV handles BOM, normalized headers, commas, escaped quotes and CRLF inside quoted fields', () => {
  const { headers, rows } = parseCsv('\uFEFF Title ,BODY\r\n"Tea, green","Quoted ""part""\r\nsecond line"\r\n"",\r\n');
  assert.deepEqual(headers, ['title', 'body']);
  assert.equal(Object.getPrototypeOf(rows[0]), null);
  assert.equal(rows[0].title, 'Tea, green');
  assert.equal(rows[0].body, 'Quoted "part"\r\nsecond line');
  assert.equal(rows[1].title, '');
  assert.equal(rows[1].body, '');
});

test('CSV accepts the final record without a newline and keeps trailing empty columns', () => {
  const { rows } = parseCsv('a,b\nvalue,');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].b, '');
  assert.equal(parseCsv('a,b\n').rows.length, 0);
});

test('CSV rejects unsafe headers after normalization and case-folding', () => {
  for (const key of ['__proto__', 'Constructor', 'ＰＲＯＴＯＴＹＰＥ']) {
    assert.throws(() => parseCsv(`${key},rating\nvalue,5`), { code: 'INVALID_CSV' });
  }
  assert.equal({}.polluted, undefined);
});

test('CSV rejects ambiguous and malformed rows', () => {
  for (const text of ['x,X\na,b', ',x\na,b', 'x,y\n"a"b,c', 'x\n"a', 'x\na"b', 'x,y\nshort', '']) {
    assert.throws(() => parseCsv(text), { code: 'INVALID_CSV' }, text);
  }
});

test('CSV accepts exactly 5 MB and rejects an otherwise valid multibyte overflow', () => {
  assert.equal(parseCsv('x\n' + 'é'.repeat(2_499_999)).rows[0].x.length, 2_499_999);
  assert.throws(() => parseCsv('x\n' + 'é'.repeat(2_500_000)), { code: 'INPUT_TOO_LARGE' });
});

test('CSV caps the number of data records, counting a multiline field once', () => {
  const allowed = 'x\n' + '"line\nnext"\n'.repeat(10_000);
  assert.equal(parseCsv(allowed).rows.length, 10_000);
  assert.throws(() => parseCsv(allowed + 'more'), { code: 'INPUT_TOO_LARGE' });
});

test('integer cents round-trip beyond the safe JSON integer range', () => {
  assert.equal(parseCents('9007199254740993', 'price'), 9007199254740993n);
  assert.equal(exactJsonInteger(9007199254740993n), '9007199254740993');
  assert.equal(exactJsonInteger(-9007199254740993n), '-9007199254740993');
  assert.equal(exactJsonInteger(53n), 53);
});

test('fixed points and signed basis points use exact half-away-from-zero rounding', () => {
  assert.equal(parseFixed('0.125', 3, 'weight'), 125n);
  assert.equal(parseFixed(4.29, 2, 'rating'), 429n);
  assert.equal(basisPoints(2n, 3n), 6667n);
  assert.equal(basisPoints(-1n, 32n), -313n);
  assert.equal(divideRounded(-1n, 2n), -1n);
  assert.throws(() => basisPoints(1n, 0n), { code: 'INVALID_AMOUNT' });
});

test('monetary parsing rejects lossy, negative and non-finite inputs', () => {
  for (const bad of [NaN, Infinity, -1, 1.1, 9007199254740992, '1e3', '0.01', '-1', null]) {
    assert.throws(() => parseCents(bad, 'price'), { code: 'INVALID_AMOUNT' });
  }
  for (const bad of [NaN, Infinity, -1, '0.0005', '2.000' ]) {
    assert.throws(() => parseFixed(bad, 2, 'rating'), { code: 'INVALID_AMOUNT' });
  }
});
