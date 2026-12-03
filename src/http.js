// -----------------------------------------------------------------------------
// The only network code: one HTTPS request to Vonage, with a timeout, the
// module's User-Agent, `Accept: application/json`, HTTP Basic auth (API key
// and secret), no redirect followed, and an answer read up to a bound.
//
// The SMS API answers HTTP 200 to almost everything, with a `status` per
// message part in the body. Every failure says whether the message may have
// left (`sent`):
//   - 'no'    : nothing was taken (a 401, a 429, a redirect, a name or
//               connection refused before the request left, or a 200 whose
//               every part carries a status the Vonage documentation lists
//               as a refusal: STATUS_REFUSED);
//   - 'maybe' : the request may have reached Vonage (a timeout, a connection
//               cut, a 5xx, any other 4xx (none is documented for the SMS
//               API), a 200 that does not read, carries status 5 (internal
//               error), a status this module does not know, or parts of which
//               some were taken). Such a send is never tried again: a second
//               try could be a second paid message.
// The credentials travel in the Authorization header only; no message here
// ever contains them, nor a phone number, nor what Vonage answered word for
// word (only the number of its status).
// -----------------------------------------------------------------------------

import { API_BASE, HTTP_TIMEOUT, MAX_ANSWER_BYTES, USER_AGENT } from './constants.js';

export class SendError extends Error {
  /**
   * `code`: a value of STATUS_REFUSED ('refused', 'credit'...), 'rate_limited'
   * (429 or status 1), 'server' (5xx), 'http' (other status), 'redirect',
   * 'timeout', 'network', 'too_large', 'unreadable', 'unknown_status',
   * 'partial'.
   */
  constructor(code, { status, sent = 'no', retryAfter, detail } = {}) {
    super(status ? `Vonage answered ${status} (${code})` : `Vonage request failed (${code})`);
    this.name = 'SendError';
    this.code = code;
    this.status = status;
    this.sent = sent;
    this.retryAfter = retryAfter;
    this.detail = detail;
  }
}

/**
 * The `status` values of the SMS API documented as a message not accepted
 * (https://developer.vonage.com/en/messaging/sms/guides/troubleshooting-sms,
 * read on 2026-12-03), and the reason each one gives. Status 5 ("Internal
 * Error": an error while the platform processed the request) is left out on
 * purpose: the message may have left.
 */
export const STATUS_REFUSED = {
  1: 'rate_limited', // Throttled: faster than the account limit
  2: 'invalid', // Missing Parameters
  3: 'invalid', // Invalid Parameters
  4: 'refused', // Invalid Credentials
  6: 'recipient', // Invalid Message (e.g. unrecognized number prefix)
  7: 'barred', // Number Barred
  8: 'account', // Partner Account Barred
  9: 'credit', // Partner Quota Violation (insufficient credit)
  10: 'busy', // Too Many Existing Binds
  11: 'account', // Account Not Enabled For HTTP
  12: 'too_long', // Message Too Long
  14: 'invalid', // Invalid Signature
  15: 'sender', // Invalid Sender Address
  22: 'invalid', // Invalid Network Code
  23: 'invalid', // Invalid Callback URL
  29: 'whitelist', // Non-Whitelisted Destination (demo account)
  32: 'invalid', // Signature And API Secret Disallowed
  33: 'recipient', // Number De-activated
};

/** Connection failures that happen before the request is written: nothing left. */
const BEFORE_SENDING =
  /^(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|EADDRNOTAVAIL|UND_ERR_CONNECT_TIMEOUT|ERR_TLS_|CERT_|DEPTH_ZERO|SELF_SIGNED|UNABLE_TO_|ERR_SSL_)/;

/** Retry-After (seconds or an HTTP date) -> milliseconds, undefined when absent or invalid. */
export function retryAfterMs(value, now) {
  if (typeof value !== 'string' || value.length > 64) return undefined;
  if (/^\d+$/.test(value.trim())) return Number(value) * 1000;
  if (!/^[A-Za-z]{3}, /.test(value)) return undefined;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - now) : undefined;
}

/** The body as text, refused past `limit` bytes (read in chunks, never whole). */
export async function readBounded(response, limit) {
  const tooLarge = () => new SendError('too_large', { status: response.status });
  const declared = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(declared) && declared > limit) {
    await response.body?.cancel?.().catch(() => {});
    throw tooLarge();
  }
  if (!response.body?.getReader) {
    const text = await response.text();
    if (Buffer.byteLength(text) > limit) throw tooLarge();
    return text;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      throw tooLarge();
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function failure(err, sentIfUnknown) {
  if (err instanceof SendError) return err;
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
    return new SendError('timeout', { sent: sentIfUnknown });
  }
  const code = String(err?.cause?.code ?? err?.code ?? '');
  return new SendError('network', { sent: BEFORE_SENDING.test(code) ? 'no' : sentIfUnknown });
}

/** The Authorization header of Basic auth (RFC 7617, UTF-8). */
export const basicAuth = (apiKey, apiSecret) =>
  `Basic ${Buffer.from(`${apiKey}:${apiSecret}`, 'utf8').toString('base64')}`;

/**
 * One request. Resolves `{ status, json }` (json undefined when a 2xx body does
 * not read); throws a SendError otherwise. `form` (an object of strings) marks
 * a send, as `application/x-www-form-urlencoded`: a failure whose outcome is
 * unknown is then `sent: 'maybe'`.
 */
export async function request(
  path,
  {
    apiKey,
    apiSecret,
    form,
    fetchImpl = globalThis.fetch,
    now = Date.now,
    timeout = HTTP_TIMEOUT,
    limit = MAX_ANSWER_BYTES,
  },
) {
  const post = form !== undefined;
  const unknown = post ? 'maybe' : 'no';
  const headers = {
    'User-Agent': USER_AGENT,
    Accept: 'application/json',
    Authorization: basicAuth(apiKey, apiSecret),
  };
  if (post) headers['Content-Type'] = 'application/x-www-form-urlencoded';
  const signal = AbortSignal.timeout(Math.max(1, timeout));
  let response;
  try {
    response = await fetchImpl(`${API_BASE}${path}`, {
      method: post ? 'POST' : 'GET',
      headers,
      body: post ? new URLSearchParams(form).toString() : undefined,
      signal,
      redirect: 'manual',
    });
  } catch (err) {
    throw failure(err, unknown);
  }
  const { status } = response;
  if (status >= 200 && status < 300) {
    // Taken: an answer that does not read never turns it into "not sent".
    let json;
    try {
      json = parse(await readBounded(response, limit));
    } catch (err) {
      if (!(err instanceof SendError)) throw failure(err, unknown);
      json = undefined;
    }
    return { status, json };
  }
  await response.body?.cancel?.().catch(() => {});
  if (status >= 300 && status < 400) throw new SendError('redirect', { status });
  // Authentication failed: the request was not taken.
  if (status === 401) throw new SendError('refused', { status });
  if (status === 429) {
    const served = Date.parse(response.headers?.get?.('date') ?? '');
    throw new SendError('rate_limited', {
      status,
      retryAfter: retryAfterMs(
        response.headers?.get?.('retry-after'),
        Number.isFinite(served) ? served : now(),
      ),
    });
  }
  // A 5xx to a send: Vonage may have taken it before failing.
  if (status >= 500) throw new SendError('server', { status, sent: unknown });
  // No other 4xx is documented for the SMS API: the message may have left.
  throw new SendError('http', { status, sent: unknown });
}

/** A part status: "0" or 0 -> 0; anything but a small integer -> undefined. */
export function statusOf(value) {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 1000) {
    return value;
  }
  if (typeof value === 'string' && /^\d{1,3}$/.test(value)) return Number(value);
  return undefined;
}

/**
 * The outcome of a 2xx answer to a send of ONE message to ONE number, which
 * Vonage may have split in parts (one entry of `messages` per part):
 * `{ id, parts }` when every part has status 0; a SendError otherwise,
 * `sent: 'no'` only when every part carries a documented refusal (the first
 * one names the reason), `sent: 'maybe'` for anything else (status 5, an
 * unknown status, some parts taken and some not, an answer that does not read).
 */
export function readSendAnswer(json, status) {
  const messages = Array.isArray(json?.messages) ? json.messages.slice(0, 50) : [];
  if (!messages.length) {
    throw new SendError(json === undefined ? 'unreadable' : 'unknown_status', {
      status,
      sent: 'maybe',
    });
  }
  const codes = messages.map((m) => statusOf(m?.status));
  if (codes.every((c) => c === 0)) {
    const raw = messages[0]?.['message-id'];
    const id = typeof raw === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(raw) ? raw : undefined;
    const count = statusOf(json['message-count']);
    const parts = Math.max(messages.length, count && count <= 20 ? count : 0);
    return { id, parts: Math.min(parts, 20) };
  }
  const first = codes.find((c) => c !== 0);
  const detail = first === undefined ? undefined : `status ${first}`;
  if (codes.every((c) => c !== undefined && c !== 0 && STATUS_REFUSED[c])) {
    throw new SendError(STATUS_REFUSED[codes[0]], { status, detail: `status ${codes[0]}` });
  }
  throw new SendError(codes.some((c) => c === 0) ? 'partial' : 'unknown_status', {
    status,
    sent: 'maybe',
    detail,
  });
}
