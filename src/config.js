// -----------------------------------------------------------------------------
// The configuration typed in Gladys, read strictly. An option out of its
// bounds is brought back inside them; an empty or unreadable one takes its
// default. The credentials, the sender and the numbers are checked here; what
// is wrong is said by a code (`issues`), never by echoing the value.
// -----------------------------------------------------------------------------

import { ACCENT_MODES, BOUNDS, CONFIG, DEFAULTS, DEFAULT_SENDER } from './constants.js';
import { PhoneError, parseRecipients } from './phone.js';

/** A strict integer option: '' or text = the default; a decimal refused; bounded. */
export function integerOption(raw, key) {
  const [min, max] = BOUNDS[key];
  let n;
  if (typeof raw === 'number') n = raw;
  else if (typeof raw === 'string' && /^\s*-?\d+\s*$/.test(raw)) n = Number(raw);
  if (!Number.isInteger(n)) return DEFAULTS[key];
  return Math.min(max, Math.max(min, n));
}

/**
 * The Vonage API key (8 characters today, shown in the API Dashboard):
 * printable ASCII without a colon (it would end the user part of Basic auth),
 * 4 to 64 characters, so a longer key of tomorrow still reads.
 */
export const validKey = (key) =>
  typeof key === 'string' && /^[\x21-\x39\x3b-\x7e]{4,64}$/.test(key);

/** The API secret: printable ASCII, 8 to 200 characters, never CR, LF, a control or a space. */
export const validSecret = (secret) =>
  typeof secret === 'string' && /^[\x21-\x7e]{8,200}$/.test(secret);

/**
 * A sender (`from`): an alphanumeric sender id (1 to 11 letters, digits or
 * spaces, at least one letter; Vonage ignores the spaces) or a number in the
 * international format (a Vonage virtual number or a short code).
 */
export const validSender = (sender) =>
  typeof sender === 'string' &&
  ((/^[A-Za-z0-9 ]{1,11}$/.test(sender) && /[A-Za-z]/.test(sender)) ||
    /^\+?[1-9]\d{3,14}$/.test(sender));

export function normalizeConfig(raw = {}) {
  const issues = [];
  const apiKey = typeof raw[CONFIG.API_KEY] === 'string' ? raw[CONFIG.API_KEY].trim() : '';
  if (!apiKey) issues.push('no_key');
  else if (!validKey(apiKey)) issues.push('bad_key');
  const apiSecret = typeof raw[CONFIG.API_SECRET] === 'string' ? raw[CONFIG.API_SECRET].trim() : '';
  if (!apiSecret) issues.push('no_secret');
  else if (!validSecret(apiSecret)) issues.push('bad_secret');

  const typed = typeof raw[CONFIG.SENDER] === 'string' ? raw[CONFIG.SENDER].trim() : '';
  if (typed && !validSender(typed)) issues.push('bad_sender');
  // A number is sent as digits only (E.164 without +), as the Vonage examples.
  const sender = !typed ? DEFAULT_SENDER : typed.replace(/^\+/, '');

  let recipients = [];
  try {
    recipients = parseRecipients(raw[CONFIG.RECIPIENTS]);
  } catch (err) {
    if (!(err instanceof PhoneError)) throw err;
    issues.push('bad_recipients');
  }
  if (!recipients.length && !issues.includes('bad_recipients')) issues.push('no_recipients');

  const accents = ACCENT_MODES.includes(raw[CONFIG.ACCENTS])
    ? raw[CONFIG.ACCENTS]
    : DEFAULTS[CONFIG.ACCENTS];
  const bad = (code) => issues.includes(code);
  return {
    apiKey: bad('bad_key') ? '' : apiKey,
    apiSecret: bad('bad_secret') ? '' : apiSecret,
    sender: bad('bad_sender') ? '' : sender,
    recipients,
    maxPerDay: integerOption(raw[CONFIG.MAX_PER_DAY], CONFIG.MAX_PER_DAY),
    maxParts: integerOption(raw[CONFIG.MAX_PARTS], CONFIG.MAX_PARTS),
    accents,
    issues,
  };
}

/** The credentials as one value (for the refusal mark and change detection). */
export const credentialsOf = (config) => `${config.apiKey}\n${config.apiSecret}`;
