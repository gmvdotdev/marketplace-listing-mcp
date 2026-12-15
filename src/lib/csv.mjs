import { DomainError, requireByteLimit } from './common.mjs';

export const MAX_CSV_ROWS = 10_000;
const UNSAFE_HEADERS = new Set(['__proto__', 'constructor', 'prototype']);

export function parseCsv(text) {
  requireByteLimit(text, 'CSV');
  let headers;
  const rows = [];
  let cells = [];
  let fieldStart = 0;
  let quotedParts = [];
  let state = 'start';

  function error(message) {
    throw new DomainError('INVALID_CSV', `CSV record ${headers ? rows.length + 2 : 1}: ${message}`);
  }

  function finishField(value) {
    cells.push(value);
    state = 'start';
  }

  function finishRecord() {
    if (!headers) {
      headers = cells.map(cell => cell.trim().normalize('NFKC').toLowerCase());
      if (headers.some(header => !header || UNSAFE_HEADERS.has(header))) {
        error('empty or unsafe header.');
      }
      if (new Set(headers).size !== headers.length) error('duplicate header.');
    } else {
      if (rows.length === MAX_CSV_ROWS) {
        throw new DomainError('INPUT_TOO_LARGE', `CSV exceeds ${MAX_CSV_ROWS} data rows.`);
      }
      if (cells.length !== headers.length) error(`expected ${headers.length} columns, found ${cells.length}.`);
      const record = Object.create(null);
      headers.forEach((header, index) => { record[header] = cells[index]; });
      rows.push(record);
    }
    cells = [];
  }

  let index = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  fieldStart = index;
  for (; index < text.length; index++) {
    const char = text[index];
    if (state === 'quoted') {
      if (char !== '"') continue;
      quotedParts.push(text.slice(fieldStart, index));
      if (text[index + 1] === '"') {
        quotedParts.push('"');
        index++;
        fieldStart = index + 1;
      } else {
        state = 'closed';
      }
      continue;
    }

    const lineBreak = char === '\n' || char === '\r';
    if (char === ',' || lineBreak) {
      finishField(state === 'closed' ? quotedParts.join('') : text.slice(fieldStart, index));
      quotedParts = [];
      if (lineBreak) {
        finishRecord();
        if (char === '\r' && text[index + 1] === '\n') index++;
      }
      fieldStart = index + 1;
      continue;
    }
    if (state === 'closed') error('unexpected data after closing quote.');
    if (char === '"') {
      if (state !== 'start') error('unexpected quote in unquoted field.');
      state = 'quoted';
      fieldStart = index + 1;
    } else {
      state = 'unquoted';
    }
  }

  if (state === 'quoted') error('unterminated quoted field.');
  if (state !== 'start' || cells.length > 0) {
    finishField(state === 'closed' ? quotedParts.join('') : text.slice(fieldStart));
    finishRecord();
  }
  if (!headers) error('header row is required.');
  return { headers, rows };
}
