export const MAX_INPUT_BYTES = 5_000_000;

export class DomainError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
  }
}

export function utf8Bytes(text) {
  return Buffer.byteLength(text, 'utf8');
}

export function characterCount(text) {
  return Array.from(text).length;
}

export function requireByteLimit(text, name, max = MAX_INPUT_BYTES) {
  if (utf8Bytes(text) > max) {
    throw new DomainError('INPUT_TOO_LARGE', `${name} exceeds ${max} UTF-8 bytes.`);
  }
}

export function toolResult(structuredContent, isError = false) {
  return {
    ...(isError ? { isError: true } : {}),
    content: [{ type: 'text', text: JSON.stringify(structuredContent) }],
    structuredContent,
  };
}

export function toolError(error) {
  const domain = error instanceof DomainError;
  return toolResult({
    error: {
      code: domain ? error.code : 'INTERNAL_ERROR',
      message: domain ? error.message : 'The tool could not complete the analysis.',
    },
  }, true);
}

export function words(text) {
  return text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu) ?? [];
}

export const STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'in', 'is',
  'it', 'of', 'on', 'or', 'the', 'to', 'was', 'with',
]);

export function lexicalOrder(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}
