import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  STATUS_REFUSED,
  SendError,
  basicAuth,
  readBounded,
  readSendAnswer,
  request,
  retryAfterMs,
} from '../src/http.js';
import { USER_AGENT } from '../src/constants.js';
import { fetchError, json } from './helpers/app.js';

const call = (out, { get = false, seen } = {}) =>
  request(get ? '/account/get-balance' : '/sms/json', {
    apiKey: 'k'.repeat(8),
    apiSecret: 's'.repeat(16),
    form: get ? undefined : { to: '447700900123', text: 'a b&c' },
    fetchImpl: async (url, init) => {
      seen?.push({ url, init });
      if (typeof out === 'string') throw fetchError(out);
      return out;
    },
    now: () => Date.parse('2026-11-14T09:00:00Z'),
  });

test('Retry-After: seconds or an HTTP date, nothing else', () => {
  const now = Date.parse('2026-11-14T09:00:00Z');
  assert.equal(retryAfterMs('120', now), 120_000);
  assert.equal(retryAfterMs('Sat, 14 Nov 2026 09:05:00 GMT', now), 300_000);
  assert.equal(retryAfterMs('Sat, 14 Nov 2026 08:00:00 GMT', now), 0);
  for (const bad of [undefined, '', '-5', '1.5', '2026-11-14', 'x'.repeat(100)]) {
    assert.equal(retryAfterMs(bad, now), undefined, String(bad));
  }
});

test('a body larger than the bound is cut before being read whole', async () => {
  const declared = new Response('x', { headers: { 'content-length': '999999' } });
  await assert.rejects(readBounded(declared, 100), { code: 'too_large' });
  let pulled = 0;
  const stream = new ReadableStream({
    pull(controller) {
      pulled += 1;
      controller.enqueue(new Uint8Array(1000));
      if (pulled > 1000) controller.close();
    },
  });
  await assert.rejects(readBounded(new Response(stream), 5000), { code: 'too_large' });
  assert.ok(pulled < 20, `stopped early (${pulled} chunks)`);
  assert.equal(await readBounded(new Response('{"a":1}'), 100), '{"a":1}');
});

test('each HTTP status says whether the message may have left', async () => {
  for (const [out, code, sent] of [
    ['timeout', 'timeout', 'maybe'],
    ['ECONNRESET', 'network', 'maybe'],
    ['ENOTFOUND', 'network', 'no'],
    ['ECONNREFUSED', 'network', 'no'],
    ['CERT_HAS_EXPIRED', 'network', 'no'],
    [json({}, 500), 'server', 'maybe'],
    [json({}, 503), 'server', 'maybe'],
    [json({}, 401), 'refused', 'no'],
    [json({}, 429), 'rate_limited', 'no'],
    // No other 4xx is documented for the SMS API: may have left.
    [json({}, 400), 'http', 'maybe'],
    [json({}, 403), 'http', 'maybe'],
    [json({}, 404), 'http', 'maybe'],
    [json({}, 408), 'http', 'maybe'],
    [json({}, 422), 'http', 'maybe'],
    [json({}, 499), 'http', 'maybe'],
    [new Response(null, { status: 301, headers: { location: 'https://x' } }), 'redirect', 'no'],
  ]) {
    await assert.rejects(call(out), (err) => {
      assert.ok(err instanceof SendError);
      assert.equal(err.code, code, String(out?.status ?? out));
      assert.equal(err.sent, sent, String(out?.status ?? out));
      return true;
    });
  }
  // A GET never "may have left".
  await assert.rejects(call('timeout', { get: true }), { code: 'timeout', sent: 'no' });
  await assert.rejects(call(json({}, 502), { get: true }), { code: 'server', sent: 'no' });
  await assert.rejects(call(json({}, 400), { get: true }), { code: 'http', sent: 'no' });
});

test('a 2xx resolves even when its body does not read', async () => {
  assert.deepEqual(await call(json({ a: 1 })), { status: 200, json: { a: 1 } });
  assert.deepEqual(await call(new Response('{', { status: 200 })), {
    status: 200,
    json: undefined,
  });
  const big = new Response('x'.repeat(100_000), { status: 200 });
  assert.deepEqual(await call(big), { status: 200, json: undefined });
});

const parts = (...statuses) => ({
  'message-count': String(statuses.length),
  messages: statuses.map((status, i) => ({
    status,
    'message-id': `0A0000000${i}ABCDEF`,
    'error-text': 'free text +33612345678',
  })),
});

test('readSendAnswer: every part 0 is accepted, its parts counted', () => {
  assert.deepEqual(readSendAnswer(parts('0'), 200), { id: '0A00000000ABCDEF', parts: 1 });
  assert.deepEqual(readSendAnswer(parts('0', '0', '0'), 200), {
    id: '0A00000000ABCDEF',
    parts: 3,
  });
  // A number status reads too; a message-count above the parts listed counts.
  assert.deepEqual(readSendAnswer({ 'message-count': '4', messages: [{ status: 0 }] }, 200), {
    id: undefined,
    parts: 4,
  });
  assert.deepEqual(
    readSendAnswer(
      { 'message-count': '999', messages: [{ status: '0', 'message-id': 'a b<' }] },
      200,
    ),
    { id: undefined, parts: 1 },
  );
});

test('readSendAnswer: only the documented refusals are "not sent"', () => {
  for (const [code, reason] of Object.entries(STATUS_REFUSED)) {
    assert.throws(() => readSendAnswer(parts(code), 200), {
      code: reason,
      sent: 'no',
      detail: `status ${code}`,
    });
    assert.throws(() => readSendAnswer(parts(code, code), 200), { code: reason, sent: 'no' });
  }
  assert.equal(STATUS_REFUSED[5], undefined, 'status 5 (internal error) may have left');
  assert.equal(STATUS_REFUSED[4], 'refused');
  assert.equal(STATUS_REFUSED[9], 'credit');
  assert.equal(STATUS_REFUSED[1], 'rate_limited');
  // Status 5, an unknown status, a status that does not read: may have left.
  for (const body of [
    parts('5'),
    parts('13'),
    parts('99'),
    parts('-1'),
    parts('4', '5'),
    parts('x'),
    parts('4.0'),
    parts(' 9'),
    parts('0x4'),
    parts(null),
    { messages: [{}] },
    { messages: [] },
    { messages: 'x' },
    {},
  ]) {
    assert.throws(() => readSendAnswer(body, 200), { code: 'unknown_status', sent: 'maybe' });
  }
  // Some parts taken, some not: the message left in part.
  assert.throws(() => readSendAnswer(parts('0', '9'), 200), {
    code: 'partial',
    sent: 'maybe',
    detail: 'status 9',
  });
  assert.throws(() => readSendAnswer(parts('1', '0'), 200), { code: 'partial', sent: 'maybe' });
  assert.throws(() => readSendAnswer(undefined, 200), { code: 'unreadable', sent: 'maybe' });
});

test('the free text of an answer is never kept', () => {
  assert.throws(
    () => readSendAnswer(parts('6'), 200),
    (err) => {
      assert.doesNotMatch(`${err.message} ${err.detail}`, /3361|free/);
      return true;
    },
  );
});

test('a 429 carries Retry-After, read against the server date', async () => {
  await assert.rejects(call(json({}, 429, { 'retry-after': '90' })), { retryAfter: 90_000 });
  await assert.rejects(
    call(
      json({}, 429, {
        'retry-after': 'Sat, 14 Nov 2026 10:02:00 GMT',
        date: 'Sat, 14 Nov 2026 10:00:00 GMT',
      }),
    ),
    { retryAfter: 120_000 },
  );
});

test('headers: Basic auth, a form to send, JSON back, User-Agent; GET without a body', async () => {
  const seen = [];
  await call(json({}), { seen });
  await call(json({}), { seen, get: true });
  const [post, get] = seen;
  assert.equal(post.url, 'https://rest.nexmo.com/sms/json');
  assert.equal(get.url, 'https://rest.nexmo.com/account/get-balance');
  assert.equal(post.init.method, 'POST');
  assert.equal(post.init.headers.Authorization, basicAuth('k'.repeat(8), 's'.repeat(16)));
  assert.equal(
    basicAuth('k'.repeat(8), 's'.repeat(16)),
    `Basic ${Buffer.from(`${'k'.repeat(8)}:${'s'.repeat(16)}`).toString('base64')}`,
  );
  assert.equal(post.init.headers['User-Agent'], USER_AGENT);
  assert.match(
    USER_AGENT,
    /^gladys-vonage\/\d+\.\d+\.\d+ \(\+https:\/\/github\.com\/LM1LC3N7\/gladys-vonage\)$/,
  );
  assert.equal(post.init.headers.Accept, 'application/json');
  assert.equal(post.init.headers['Content-Type'], 'application/x-www-form-urlencoded');
  assert.equal(post.init.body, 'to=447700900123&text=a+b%26c');
  assert.doesNotMatch(post.init.body, /api_key|api_secret|sss/);
  assert.equal(post.init.redirect, 'manual');
  assert.equal(get.init.method, 'GET');
  assert.equal(get.init.body, undefined);
  assert.equal(get.init.headers['Content-Type'], undefined);
  assert.doesNotMatch(get.url, /\?/, 'no credential in the URL');
});

test('a 4xx body is never read', async () => {
  let pulled = 0;
  const stream = new ReadableStream({
    pull(controller) {
      pulled += 1;
      controller.enqueue(new TextEncoder().encode(' '.repeat(1000)));
      if (pulled > 10_000) controller.close();
    },
  });
  await assert.rejects(call(new Response(stream, { status: 400 })), { code: 'http' });
  assert.ok(pulled < 5, `stopped early (${pulled} chunks)`);
});
