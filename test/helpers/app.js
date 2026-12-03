// -----------------------------------------------------------------------------
// The app against the SDK's fake Gladys, a scripted Vonage API and a virtual
// clock (each read moves it 1 µs).
// -----------------------------------------------------------------------------

import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { App } from '../../src/app.js';
import { ACTIONS, API_BASE, SCENE_ACTION } from '../../src/constants.js';
import { createMemoryStore } from '../../src/store.js';
import { testClock } from './clock.js';

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
export const NOW = Date.parse('2026-11-14T09:00:00Z');
/** Test credentials, built at run time (never a value in the real format in the source). */
export const KEY = ['test', 'key', '01'].join('-');
export const SECRET = ['Test', 'Secret', 'value', '42'].join('_');

export const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

let seq = 0;
const id = () => `0A00000${String((seq += 1)).padStart(9, '0')}`;
/**
 * A Vonage SMS API answer to a send of one message: one entry per part, each
 * with its `status` ("0" = accepted), as the documented example.
 */
export const answer = (statuses = ['0'], { to = '447700900123' } = {}) =>
  json({
    'message-count': String(statuses.length),
    messages: statuses.map((status) =>
      status === '0'
        ? {
            to,
            'message-id': id(),
            status,
            'remaining-balance': '3.14159265',
            'message-price': '0.03330000',
            network: '12345',
            'client-ref': 'gladys',
          }
        : { status, 'error-text': `Free text ${status} +33612345678` },
    ),
  });
export const accepted = (parts = 1) => answer(Array(parts).fill('0'));
/** A refusal or another status, on every part. */
export const status = (code, parts = 1) => answer(Array(parts).fill(String(code)));

/** A fetch failure like undici's: `code` on the cause, or a timeout. */
export function fetchError(kind) {
  if (kind === 'timeout') {
    const err = new Error('The operation was aborted due to timeout');
    err.name = 'TimeoutError';
    return err;
  }
  const err = new TypeError('fetch failed');
  err.cause = Object.assign(new Error(kind), { code: kind });
  return err;
}

/**
 * Vonage: `api.handler(request)` returns a Response, or a string naming a
 * failure ('timeout', 'ECONNRESET', 'ENOTFOUND'…); none = accepted.
 */
export function createApi() {
  const api = { requests: [], handler: undefined, inFlight: 0, peak: 0 };
  api.sends = () => api.requests.filter((r) => r.method === 'POST');
  api.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    const request = {
      url: String(url),
      path: `${u.pathname}${u.search}`,
      method: init.method,
      headers: init.headers ?? {},
      body: init.body ? Object.fromEntries(new URLSearchParams(init.body)) : undefined,
      init,
    };
    api.requests.push(request);
    api.inFlight += 1;
    api.peak = Math.max(api.peak, api.inFlight);
    try {
      if (u.origin !== API_BASE) return new Response('nope', { status: 404 });
      const out = api.handler ? await api.handler(request) : undefined;
      if (typeof out === 'string') throw fetchError(out);
      if (out instanceof Response) return out;
      if (request.method === 'POST') return accepted();
      return json({ value: 12.5, autoReload: false });
    } finally {
      api.inFlight -= 1;
    }
  };
  return api;
}

export const BASE_CONFIG = {
  api_key: KEY,
  api_secret: SECRET,
  recipients: '+33 6 12 34 56 78, +44 7700 900123',
};
/** The numbers of BASE_CONFIG, as Vonage receives them (digits only). */
export const FR = '33612345678';
export const UK = '447700900123';

export async function setup({
  config = BASE_CONFIG,
  store = createMemoryStore(),
  now = NOW,
  start = true,
  handler,
  getConfig,
} = {}) {
  const gladys = createFakeGladys({ selector: 'vonage', config });
  if (getConfig) gladys.getConfig = getConfig;
  const clock = testClock({ start: now });
  const api = createApi();
  api.handler = handler;
  const lines = [];
  const log = (...args) => lines.push(args.map(String).join(' '));
  let random = 0;
  const app = new App({
    gladys,
    logger: { info: log, warn: log, error: log, debug: log },
    now: clock.now,
    monotonic: clock.monotonic,
    timers: clock.timers,
    store,
    fetchImpl: api.fetch,
    random: (n) => String((random += 1)).padStart(n * 2, 'a'),
  });
  gladys.onSceneAction(SCENE_ACTION, (fields) => app.sceneSend(fields));
  gladys.onAction(ACTIONS.TEST, (fields) => app.testSend(fields));
  gladys.onAction(ACTIONS.CHECK, () => app.checkAccount());
  gladys.onConfigUpdated((c) => app.configUpdated(c));
  gladys.on('connected', () => app.connected());
  const wait = async (ms) => {
    await clock.advance(ms);
    await app.idle();
  };
  if (start) {
    await gladys.connect();
    await wait(0);
  }
  /** The scene action, as Gladys runs it: resolves the ack. */
  const scene = (fields) => gladys.fake.sceneAction(SCENE_ACTION, fields);
  return { app, gladys, clock, store, api, wait, lines, scene };
}

/** Everything the module wrote outside the API: logs, statuses, /data. */
export function leaked({ lines, gladys, store }) {
  return [
    ...lines,
    JSON.stringify(gladys.fake.connectionStatuses),
    JSON.stringify(store.data ?? {}),
  ].join('\n');
}
