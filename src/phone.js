// -----------------------------------------------------------------------------
// Phone numbers: Vonage wants them in the international format (E.164,
// sent as "447700900123", digits only). The module serves every country, so a national number
// ("0612345678") cannot be read without guessing its country: only numbers
// written with + or 00 and 8 to 15 digits are accepted. Pure.
//
// A number is never written whole in a log or a message: `mask()`.
// -----------------------------------------------------------------------------

import { MAX_RECIPIENTS } from './constants.js';

export class PhoneError extends Error {
  constructor(code, masked) {
    super(code);
    this.name = 'PhoneError';
    this.code = code; // 'invalid', 'national', 'too_many'
    this.masked = masked;
  }
}

/** "+336******78": the first 3 digits and the last 2, never more. */
export function mask(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  if (digits.length < 7) return '***';
  return `+${digits.slice(0, 3)}${'*'.repeat(digits.length - 5)}${digits.slice(-2)}`;
}

/** One number typed by the user -> "+<digits>" (E.164), or a PhoneError. */
export function normalizePhone(raw) {
  if (typeof raw !== 'string') throw new PhoneError('invalid', '***');
  const compact = raw.replace(/[\s.\-()/\u00a0]/g, '');
  const masked = mask(compact);
  if (compact.length > 20 || !/^\+?\d+$/.test(compact)) throw new PhoneError('invalid', masked);
  let digits;
  if (/^\+\d{8,15}$/.test(compact)) digits = compact.slice(1);
  else if (/^00\d{8,15}$/.test(compact)) digits = compact.slice(2);
  else if (/^0\d{6,14}$/.test(compact)) throw new PhoneError('national', masked);
  else throw new PhoneError('invalid', masked);
  // A country calling code never starts with 0.
  if (digits.startsWith('0')) throw new PhoneError('invalid', masked);
  return `+${digits}`;
}

/** A list typed by the user (commas, semicolons, new lines) -> unique E.164 numbers. */
export function parseRecipients(raw, max = MAX_RECIPIENTS) {
  if (raw === undefined || raw === null) return [];
  if (typeof raw !== 'string') throw new PhoneError('invalid', '***');
  const parts = raw
    .split(/[,;\n\r]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length > max * 4) throw new PhoneError('too_many', '');
  const numbers = [];
  for (const part of parts) {
    const number = normalizePhone(part);
    if (!numbers.includes(number)) numbers.push(number);
  }
  if (numbers.length > max) throw new PhoneError('too_many', '');
  return numbers;
}
