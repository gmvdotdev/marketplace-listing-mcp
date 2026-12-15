import { DomainError } from './common.mjs';

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);

export function parseCents(value, name) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) {
    return BigInt(value);
  }
  if (typeof value === 'string' && /^[0-9]{1,30}$/.test(value)) {
    return BigInt(value);
  }
  throw new DomainError('INVALID_AMOUNT', `${name} must be nonnegative integer cents (a safe integer or a decimal string of up to 30 digits).`);
}

export function parseFixed(value, digits, name) {
  const text = typeof value === 'number' && Number.isFinite(value) ? String(value) : value;
  const parts = typeof text === 'string' && /^(\d{1,12})(?:\.(\d{1,3}))?$/.exec(text);
  if (!parts || (parts[2]?.length ?? 0) > digits) {
    throw new DomainError('INVALID_AMOUNT', `${name} must be a nonnegative decimal with up to ${digits} fractional digits.`);
  }
  return BigInt(parts[1] + (parts[2] ?? '').padEnd(digits, '0'));
}

export function divideRounded(numerator, denominator) {
  if (denominator <= 0n) {
    throw new DomainError('INVALID_AMOUNT', 'Division requires a positive denominator.');
  }
  const magnitude = numerator < 0n ? -numerator : numerator;
  const rounded = (magnitude + denominator / 2n) / denominator;
  return numerator < 0n ? -rounded : rounded;
}

export function basisPoints(numerator, denominator) {
  return divideRounded(numerator * 10_000n, denominator);
}

export function exactJsonInteger(value) {
  return value >= -MAX_SAFE && value <= MAX_SAFE ? Number(value) : value.toString();
}
