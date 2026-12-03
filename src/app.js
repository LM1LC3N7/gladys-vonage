// -----------------------------------------------------------------------------
// The integration: sends SMS through the Vonage SMS API when a scene reaches
// its action or the user clicks the test button, and at no other time (no
// polling, nothing at start, nothing on a configuration change). Messages go
// only to the numbers listed in the configuration.
//
// Guards, in the order a send meets them:
//   - one request in flight at a time (a queue of 20 at most, each job with
//     its own deadline: a job whose time is over sends nothing);
//   - a pause after a 429 or a status 1 "Throttled" (Retry-After when given,
//     bounded 60 s to 6 h) or a 5xx (60 s, doubled on repeat, 6 h at most),
//     kept in /data;
//   - refused credentials (401 or status 4) are never sent again by a scene:
//     two 8-bit salted fingerprints are kept in /data, lifted by new
//     credentials or by a success of the test button;
//   - the daily cap (rolling 24 hours): the SMS billed (parts counted), plus
//     this one, must not pass `max_sms_per_day`. A send is counted before its
//     request leaves, and given back only when Vonage surely did not take it;
//     the times are kept in /data so a restart does not reset the cap; while
//     /data cannot keep them, a spare budget of 2 SMS per 24 hours;
//   - the allowed numbers are read again just before each request;
//   - a send that may have left (timeout, connection cut, 5xx, an undocumented
//     4xx or status, an answer that does not read) is never tried again: a
//     second try could be a second paid message.
//
// Clocks: `monotonic` decides (cap window, pause, deadlines); `now` (wall)
// only dates /data and the status.
// -----------------------------------------------------------------------------

import { createHmac, randomBytes } from 'node:crypto';
import {
  BALANCE_PATH,
  BUTTON_BUDGET,
  CLIENT_REF,
  CAP_WINDOW,
  LOAD_TIMEOUT,
  MAX_QUEUE,
  MAX_SENDS_KEPT,
  PAUSE_MAX,
  PAUSE_MIN,
  SAVE_TIMEOUT,
  SCENE_BUDGET,
  SEND_MARGIN,
  SPARE_SMS,
  SMS_PATH,
  STATUS_TIMEOUT,
  STORE_RETRY,
} from './constants.js';
import { credentialsOf, normalizeConfig } from './config.js';
import { SendError, readSendAnswer, request } from './http.js';
import { T, reasonMessage, sceneError, utcTime } from './i18n.js';
import { PhoneError, mask, normalizePhone, parseRecipients } from './phone.js';
import { prepareText } from './text.js';

const realTimers = { setTimeout, clearTimeout };
const CONFIG_RETRY = [5_000, 10_000, 30_000, 60_000, 300_000];

/** Failures after which the remaining recipients of the same message are not tried. */
const STOPS_ALL = new Set([
  'refused',
  'credit',
  'sender',
  'account',
  'busy',
  'too_long',
  'rate_limited',
  'server',
  'timeout',
  'network',
  'redirect',
  'http',
  'too_large',
  'unreadable',
  'unknown_status',
  'partial',
]);

/** Configuration issues that stop every send, in the order they are told. */
const BLOCKING = [
  'no_key',
  'bad_key',
  'no_secret',
  'bad_secret',
  'bad_sender',
  'bad_recipients',
  'no_recipients',
];
/** Failures that leave a lasting word in the status. */
const LASTING = new Set(['credit', 'sender', 'account']);

/** A refused send: nothing left. `code` is a key of T.reason. */
export class NotSent extends Error {
  constructor(code) {
    super(code);
    this.name = 'NotSent';
    this.code = code;
  }
}

/**
 * An 8-bit fingerprint of the credentials under `label`: enough to recognise
 * them, never to find them back. Two labels are kept (16 bits together), so a
 * new key matches a refused one by chance once in 65 536 after a restart.
 */
export const keyMark = (salt, credentials, label = 'a') =>
  createHmac('sha256', salt).update(`${label}:${credentials}`).digest('hex').slice(0, 2);
const LABELS = ['a', 'b'];

export class App {
  constructor({
    gladys,
    logger = console,
    now = Date.now,
    monotonic = () => performance.now(),
    timers = realTimers,
    store,
    fetchImpl = (...args) => globalThis.fetch(...args),
    random = (n) => randomBytes(n).toString('hex'),
  }) {
    Object.assign(this, { gladys, logger, now, monotonic, timers, store, fetchImpl, random });
    this.config = undefined;
    this.configTries = 0;
    this.configTimer = undefined;
    this.configReading = undefined;
    /** /data: undefined (not read yet), 'ok', 'missing' or 'unreadable'. */
    this.dataState = undefined;
    this.loading = undefined;
    this.loadTimer = undefined;
    this.storeTimer = undefined;
    /** The last save of /data failed or took too long (said in the status). */
    this.saveFailed = false;
    this.salt = undefined;
    this.refusedMark = undefined;
    /** SMS counted for the cap: { mono, wall, parts, spare? }. */
    this.sends = [];
    this.pause = { untilMono: 0, untilWall: 0, why: undefined, streak: 0 };
    this.pauseTimer = undefined;
    this.lastIssue = undefined;
    this.queue = Promise.resolve();
    this.waiting = 0;
    this.running = false;
    this.generation = 0;
    this.lastStatus = undefined;
    this.statusJob = Promise.resolve();
  }

  // --- Life cycle ---------------------------------------------------------------

  async start() {
    this.running = true;
    const gen = (this.generation += 1);
    this.loadState();
    await this.readConfig(gen);
  }

  /** Every (re)connection: started once, then the config read again and the status re-sent. */
  async connected() {
    if (!this.running) return this.start();
    this.lastStatus = undefined;
    await this.readConfig(this.generation);
    this.publishStatus();
  }

  async stop() {
    this.running = false;
    this.generation += 1;
    for (const key of ['configTimer', 'loadTimer', 'storeTimer', 'pauseTimer']) {
      if (this[key]) this.timers.clearTimeout(this[key]);
      this[key] = undefined;
    }
    await this.idle();
  }

  /** Resolves when the queued sends and the status are done (tests, stop). */
  async idle() {
    await this.queue;
    await this.statusJob;
  }

  // --- Configuration ------------------------------------------------------------

  /** Reads the configuration; on failure, again later, spaced, without end. */
  async readConfig(gen) {
    if (this.configReading) return this.configReading;
    this.configReading = (async () => {
      try {
        const raw = await this.gladys.getConfig();
        if (gen !== this.generation) return;
        this.applyConfig(raw);
      } catch (err) {
        if (gen !== this.generation) return;
        const delay = CONFIG_RETRY[Math.min(this.configTries, CONFIG_RETRY.length - 1)];
        this.configTries += 1;
        this.logger.warn(
          `Configuration not read (${err?.message ?? err}): new try in ${delay / 1000} s`,
        );
        if (!this.config)
          this.publishStatus({ connected: false, message: T.status.config_unread(delay / 1000) });
        if (this.configTimer) this.timers.clearTimeout(this.configTimer);
        this.configTimer = this.timers.setTimeout(() => {
          this.configTimer = undefined;
          if (this.running && gen === this.generation) this.readConfig(gen);
        }, delay);
      } finally {
        this.configReading = undefined;
      }
    })();
    return this.configReading;
  }

  /**
   * Every configuration read (start, reconnection, retry, onConfigUpdated).
   * Credentials changed during the run, compared as they are in memory, lift
   * the refusal: new ones are always tried (their marks could match the
   * refused ones by chance).
   */
  applyConfig(raw) {
    const before = this.config ? credentialsOf(this.config) : undefined;
    this.config = normalizeConfig(raw ?? {});
    this.configTries = 0;
    if (this.configTimer) this.timers.clearTimeout(this.configTimer);
    this.configTimer = undefined;
    if (before !== undefined && before !== credentialsOf(this.config) && this.refusedMark) {
      this.refusedMark = undefined;
      this.save();
    }
    this.publishStatus();
  }

  /** onConfigUpdated: nothing is sent, only the status changes. */
  configUpdated(raw) {
    this.applyConfig(raw);
  }

  /** The config for a send: read once more (bounded) when not read yet. */
  async configForSend() {
    if (!this.config && this.running) {
      let timer;
      const late = new Promise((resolve) => {
        timer = this.timers.setTimeout(resolve, 3_000);
      });
      await Promise.race([this.readConfig(this.generation), late]);
      this.timers.clearTimeout(timer);
    }
    if (!this.config) throw new NotSent('config_unread');
    return this.config;
  }

  // --- /data ----------------------------------------------------------------------

  /**
   * One read at a time. A read that takes more than 3 s counts as unreadable
   * for now (its result is still applied if it ends); unreadable: read again
   * every 10 s.
   */
  loadState() {
    if (this.loading || this.dataState === 'ok' || this.dataState === 'missing') return;
    const gen = this.generation;
    this.loading = Promise.resolve()
      .then(() => this.store.load())
      .catch(() => ({ status: 'unreadable' }))
      .then((result) => {
        this.loading = undefined;
        if (this.loadTimer) this.timers.clearTimeout(this.loadTimer);
        this.loadTimer = undefined;
        if (gen !== this.generation || !this.running) return;
        this.restore(result);
      });
    if (this.loadTimer) this.timers.clearTimeout(this.loadTimer);
    this.loadTimer = this.timers.setTimeout(() => {
      this.loadTimer = undefined;
      if (this.loading && gen === this.generation && this.running) {
        this.restore({ status: 'unreadable' });
      }
    }, LOAD_TIMEOUT);
  }

  /** The next read of an unreadable /data, 10 s later (later again while one hangs). */
  retryLoad() {
    if (this.storeTimer || !this.running) return;
    this.storeTimer = this.timers.setTimeout(() => {
      this.storeTimer = undefined;
      if (!this.running) return;
      if (this.loading) this.retryLoad();
      else this.loadState();
    }, STORE_RETRY);
  }

  /** Before a send: /data read, or found unreadable (the first read is bounded). */
  async dataForSend() {
    if (this.dataState !== undefined || !this.running) return;
    let timer;
    const late = new Promise((resolve) => {
      timer = this.timers.setTimeout(resolve, LOAD_TIMEOUT + 100);
    });
    await Promise.race([this.loading ?? Promise.resolve(), late]);
    this.timers.clearTimeout(timer);
    if (this.dataState === undefined) throw new NotSent('data_pending');
  }

  restore(result) {
    if (result.status === 'unreadable') {
      if (this.dataState !== 'unreadable')
        this.logger.warn('/data is unreadable or too slow: read again every 10 s');
      this.dataState = 'unreadable';
      this.publishStatus();
      this.retryLoad();
      return;
    }
    const data = result.status === 'ok' ? result.data : {};
    // A file that reads but whose list of sends does not: unreadable (the caps
    // never open on a damaged file).
    if (result.status === 'ok' && !Array.isArray(data.sends)) {
      this.restore({ status: 'unreadable' });
      return;
    }
    const hadSends = this.sends.length > 0;
    const wall = this.now();
    const mono = this.monotonic();
    // The sends of the last 24 hours. A time in the future (a wall clock set
    // back) is counted as now: the cap stays on the safe side for a day at most.
    const kept = [];
    for (const item of Array.isArray(data.sends) ? data.sends.slice(-MAX_SENDS_KEPT) : []) {
      // An entry that does not read counts as a send of now: never ignored,
      // the cap stays on the safe side.
      const goodWall = typeof item?.wall === 'number' && Number.isFinite(item.wall);
      const goodParts = Number.isInteger(item?.parts) && item.parts >= 1 && item.parts <= 20;
      const itemWall = goodWall ? item.wall : wall;
      const parts = goodParts
        ? item.parts
        : Number.isInteger(item?.parts) && item.parts > 20
          ? 20
          : 1;
      const age = Math.max(0, wall - itemWall);
      if (age >= CAP_WINDOW) continue;
      kept.push({ mono: mono - age, wall: Math.min(itemWall, wall), parts });
    }
    this.sends = [...kept, ...this.sends].slice(-MAX_SENDS_KEPT);
    // The pause: a remaining time bounded by the maximum.
    const until = data.pause?.until;
    if (typeof until === 'number' && Number.isFinite(until) && until > wall) {
      const left = Math.min(until - wall, PAUSE_MAX);
      if (mono + left > this.pause.untilMono) {
        this.setPause(left, data.pause.why === 'rate_limited' ? 'rate_limited' : 'server', false);
      }
      if (Number.isInteger(data.pause.streak) && data.pause.streak >= 0 && data.pause.streak < 20) {
        this.pause.streak = Math.max(this.pause.streak, data.pause.streak);
      }
    }
    // The refused key: its mark under the salt of /data.
    const oldSalt = this.salt;
    const oldMark = this.refusedMark;
    if (typeof data.salt === 'string' && /^[0-9a-f]{32}$/.test(data.salt)) {
      this.salt = data.salt;
      this.refusedMark =
        Array.isArray(data.refused) &&
        data.refused.length === LABELS.length &&
        data.refused.every((m) => typeof m === 'string' && /^[0-9a-f]{2}$/.test(m))
          ? [...data.refused]
          : undefined;
    }
    // A refusal seen in this run (before /data read) is kept under the new salt.
    const creds = this.config ? credentialsOf(this.config) : undefined;
    const carried =
      oldMark &&
      oldSalt &&
      creds &&
      LABELS.every((l, i) => keyMark(oldSalt, creds, l) === oldMark[i]);
    if (carried) this.markRefused(creds);
    const wasUnreadable = this.dataState === 'unreadable';
    this.dataState = result.status;
    this.publishStatus();
    // What this run counted before /data was read is written now.
    if (wasUnreadable || hadSends || carried) this.save();
  }

  snapshot() {
    return {
      salt: this.salt,
      refused: this.refusedMark ?? null,
      pause:
        this.pause.untilMono > this.monotonic()
          ? { until: this.pause.untilWall, why: this.pause.why, streak: this.pause.streak }
          : { streak: this.pause.streak },
      sends: this.sends.map(({ wall, parts }) => ({ wall, parts })),
    };
  }

  /** Saves the state, bounded in time; never over an unreadable /data. Resolves true when saved. */
  async save() {
    if (this.dataState !== 'ok' && this.dataState !== 'missing') return false;
    if (!this.salt) this.salt = this.random(16);
    let timer;
    const late = new Promise((resolve) => {
      timer = this.timers.setTimeout(() => resolve('timeout'), SAVE_TIMEOUT);
    });
    try {
      const job = this.store.save(this.snapshot()).then(() => 'ok');
      job.catch(() => {});
      const outcome = await Promise.race([job, late]);
      if (outcome !== 'ok') this.logger.warn('/data not saved in time');
      else if (this.dataState === 'missing') this.dataState = 'ok';
      this.noteSave(outcome === 'ok');
      return outcome === 'ok';
    } catch (err) {
      this.logger.warn(`/data not saved: ${err?.code ?? err?.message ?? err}`);
      this.noteSave(false);
      return false;
    } finally {
      this.timers.clearTimeout(timer);
    }
  }

  noteSave(ok) {
    if (this.saveFailed === !ok) return;
    this.saveFailed = !ok;
    this.publishStatus();
  }

  // --- Guards -----------------------------------------------------------------------

  markRefused(credentials) {
    if (!this.salt) this.salt = this.random(16);
    this.refusedMark = LABELS.map((l) => keyMark(this.salt, credentials, l));
  }

  isRefused(credentials) {
    return Boolean(
      this.refusedMark &&
      this.salt &&
      LABELS.every((l, i) => keyMark(this.salt, credentials, l) === this.refusedMark[i]),
    );
  }

  /** A pause of `ms` (60 s to 6 h; a pause read back from /data keeps its remaining time). */
  setPause(ms, why, grow = true) {
    const delay = Math.min(PAUSE_MAX, Math.max(grow ? PAUSE_MIN : 1, ms));
    const mono = this.monotonic();
    this.pause.untilMono = mono + delay;
    this.pause.untilWall = this.now() + delay;
    this.pause.why = why;
    if (grow) this.pause.streak = Math.min(this.pause.streak + 1, 19);
    if (this.pauseTimer) this.timers.clearTimeout(this.pauseTimer);
    this.pauseTimer = this.timers.setTimeout(() => {
      this.pauseTimer = undefined;
      this.publishStatus();
    }, delay + 1);
  }

  paused(mono) {
    return mono < this.pause.untilMono;
  }

  /**
   * SMS parts counted in the 24 hours before `mono`; `spare`: only the sends
   * made while /data could not keep them.
   */
  used(mono, spare = false) {
    this.sends = this.sends.filter((s) => mono - s.mono < CAP_WINDOW);
    let n = 0;
    for (const s of this.sends) if (!spare || s.spare) n += s.parts;
    return n;
  }

  // --- Sending ------------------------------------------------------------------------

  /**
   * Sends `rawText` by SMS to the numbers typed, which must all be allowed (empty: every allowed
   * number). Resolves the outcome `{ accepted, uncertain, notSent, ids,
   * reasons, truncated }`; throws NotSent when nothing could start.
   */
  async send({ recipients: rawRecipients, text: rawText, budget, button = false }) {
    const start = this.monotonic();
    const deadline = start + budget;
    const config = await this.configForSend();
    for (const issue of BLOCKING) if (config.issues.includes(issue)) throw new NotSent(issue);
    await this.dataForSend();
    let numbers = config.recipients;
    // Empty (absent, null, blank) means every allowed number; any other type
    // (a list, a number from a scene variable) is refused, never "all".
    if (rawRecipients !== undefined && rawRecipients !== null && typeof rawRecipients !== 'string')
      throw new NotSent('bad_number');
    if (typeof rawRecipients === 'string' && rawRecipients.trim() !== '') {
      try {
        numbers = parseRecipients(rawRecipients);
      } catch (err) {
        if (!(err instanceof PhoneError)) throw err;
        throw new NotSent(err.code === 'national' ? 'national' : 'bad_number');
      }
      if (numbers.some((n) => !config.recipients.includes(n))) throw new NotSent('not_listed');
    }
    if (!numbers.length) throw new NotSent('no_recipients');
    const prepared = prepareText(rawText, { maxParts: config.maxParts, accents: config.accents });
    if (!prepared.text) throw new NotSent('empty_text');
    if (this.waiting >= MAX_QUEUE) throw new NotSent('queue_full');

    this.waiting += 1;
    const gen = this.generation;
    const job = this.queue.then(() => this.sendAll({ numbers, prepared, deadline, button, gen }));
    this.queue = job.catch(() => {});
    try {
      return await job;
    } finally {
      this.waiting -= 1;
    }
  }

  async sendAll({ numbers, prepared, deadline, button, gen }) {
    const out = {
      accepted: 0,
      uncertain: 0,
      notSent: 0,
      ids: [],
      reasons: new Set(),
      truncated: prepared.truncated,
    };
    let stopAll;
    for (const to of numbers) {
      if (!stopAll) stopAll = this.blocked({ deadline, gen, button, parts: prepared.parts });
      if (stopAll) {
        out.notSent += 1;
        out.reasons.add(stopAll);
        continue;
      }
      const result = await this.sendOne({ to, prepared, gen, button, deadline });
      if (result.ok) {
        out.accepted += 1;
        if (result.id) out.ids.push(result.id);
        continue;
      }
      if (result.sent === 'maybe') out.uncertain += 1;
      else out.notSent += 1;
      out.reasons.add(result.code);
      if (STOPS_ALL.has(result.code)) stopAll = result.code;
    }
    this.publishStatus();
    return out;
  }

  /**
   * Why nothing more may leave now, or undefined. Read once per decision.
   * `unsaved`: the save before this send failed. While /data is unreadable or
   * cannot be written, only the spare budget may leave (counted in memory).
   */
  blocked({ deadline, gen, button, parts, unsaved = false }) {
    const mono = this.monotonic();
    const config = this.config;
    if (!this.running || gen !== this.generation) return 'stopped';
    if (deadline - mono < SEND_MARGIN) return 'time';
    if (this.paused(mono)) return 'paused';
    for (const issue of BLOCKING) if (config.issues.includes(issue)) return issue;
    // A button may try refused credentials again (its success lifts the refusal).
    if (!button && this.isRefused(credentialsOf(config))) return 'refused';
    if (this.used(mono) + parts > config.maxPerDay) return 'cap';
    if (this.unsafe(unsaved) && this.used(mono, true) + parts > SPARE_SMS) return 'data_unsafe';
    return undefined;
  }

  /** /data cannot keep a send now: not read (unreadable, too slow) or the last save failed. */
  unsafe(unsaved) {
    return unsaved || (this.dataState !== 'ok' && this.dataState !== 'missing');
  }

  /**
   * The form of one message to `to` (digits only, as the Vonage examples):
   * `type: unicode` when the text leaves the GSM alphabet, else `text`.
   */
  formOf(to, prepared, config) {
    return {
      from: config.sender,
      to: to.replace(/^\+/, ''),
      text: prepared.text,
      type: prepared.encoding === 'UNICODE' ? 'unicode' : 'text',
      'client-ref': CLIENT_REF,
    };
  }

  async sendOne({ to, prepared, gen, button, deadline }) {
    const entry = { mono: this.monotonic(), wall: this.now(), parts: prepared.parts };
    // Counted before the request leaves: a crash after it cannot free the slot.
    this.sends.push(entry);
    const saved = await this.save();
    // Read again after the save, this send set apart: the integration, the
    // configuration issues, the refusal, the pause, the cap, the spare budget
    // when the save failed and the allowed numbers as they
    // are now, just before the request (the margin of the deadline covered
    // the save: only a deadline already passed refuses here).
    this.release(entry);
    const config = this.config;
    let late = this.blocked({
      deadline: deadline + SEND_MARGIN,
      gen,
      button,
      parts: prepared.parts,
      unsaved: !saved,
    });
    if (!late && !config.recipients.includes(to)) late = 'not_listed';
    if (late) return { ok: false, sent: 'no', code: late };
    entry.spare = !saved;
    this.sends.push(entry);
    try {
      const { status, json } = await request(SMS_PATH, {
        apiKey: config.apiKey,
        apiSecret: config.apiSecret,
        form: this.formOf(to, prepared, config),
        fetchImpl: this.fetchImpl,
        now: this.now,
      });
      const { id, parts } = readSendAnswer(json, status);
      // The cap counts what Vonage billed when it says more parts.
      if (parts > entry.parts) entry.parts = parts;
      this.pause.streak = 0;
      this.lastIssue = undefined;
      if (this.isRefused(credentialsOf(config))) this.refusedMark = undefined;
      this.logger.info(`SMS accepted by Vonage for ${mask(to)} (${entry.parts} part(s))`);
      await this.save();
      return { ok: true, id };
    } catch (err) {
      if (!(err instanceof SendError)) throw err;
      if (err.sent !== 'maybe') this.release(entry);
      this.onFailure(err, config);
      this.logger.warn(
        `SMS to ${mask(to)} ${err.sent === 'maybe' ? 'may have left' : 'not sent'}: ${err.code}${err.status ? ` (${err.status})` : ''}${err.detail ? ` ${err.detail}` : ''}`,
      );
      await this.save();
      return { ok: false, sent: err.sent, code: err.code };
    }
  }

  release(entry) {
    const i = this.sends.indexOf(entry);
    if (i >= 0) this.sends.splice(i, 1);
  }

  /** What a failure changes for the next sends (pause, refusal, status). */
  onFailure(err, config) {
    if (err.code === 'refused') {
      this.markRefused(credentialsOf(config));
    } else if (err.code === 'rate_limited') {
      this.setPause(err.retryAfter ?? PAUSE_MIN * 2 ** this.pause.streak, 'rate_limited');
    } else if (err.code === 'server') {
      this.setPause(PAUSE_MIN * 2 ** this.pause.streak, 'server');
    } else if (LASTING.has(err.code)) {
      this.lastIssue = err.code;
    }
  }

  // --- Handlers -----------------------------------------------------------------------

  /** Scene action "send_sms": outputs, or an error for the scene log. */
  async sceneSend(fields = {}) {
    let out;
    try {
      out = await this.send({
        recipients: fields.recipients,
        text: fields.text,
        budget: SCENE_BUDGET,
      });
    } catch (err) {
      if (err instanceof NotSent) throw sceneError(reasonMessage(err.code));
      throw err;
    }
    if (!out.accepted) throw sceneError(T.summary(out));
    return {
      sent: out.accepted,
      not_sent: out.notSent + out.uncertain,
      message_ids: out.ids.join(','),
      truncated: out.truncated,
    };
  }

  /** Button "Send a test SMS" to one allowed number (empty: the first one). */
  async testSend(fields = {}) {
    const phone = typeof fields.phone === 'string' ? fields.phone.trim() : '';
    if (phone) {
      try {
        normalizePhone(phone);
      } catch (err) {
        if (!(err instanceof PhoneError)) throw err;
        return reasonMessage(err.code === 'national' ? 'national' : 'bad_number');
      }
    }
    try {
      const out = await this.send({
        recipients: phone || this.config?.recipients?.[0] || '',
        text: T.testText,
        budget: BUTTON_BUDGET,
        button: true,
      });
      return T.summary(out);
    } catch (err) {
      if (err instanceof NotSent) return reasonMessage(err.code);
      throw err;
    }
  }

  /** Button "Check the account": no message, one GET in the queue. */
  async checkAccount() {
    let config;
    try {
      config = await this.configForSend();
      for (const issue of BLOCKING.slice(0, 4)) {
        if (config.issues.includes(issue)) throw new NotSent(issue);
      }
      if (this.waiting >= MAX_QUEUE) throw new NotSent('queue_full');
    } catch (err) {
      if (err instanceof NotSent)
        return reasonMessage(err.code, { en: 'Not checked', fr: 'Non vérifié' });
      throw err;
    }
    this.waiting += 1;
    const gen = this.generation;
    const job = this.queue.then(() => this.runCheck(config, gen));
    this.queue = job.catch(() => {});
    try {
      return await job;
    } finally {
      this.waiting -= 1;
    }
  }

  async runCheck(config, gen) {
    const prefix = { en: 'Not checked', fr: 'Non vérifié' };
    if (!this.running || gen !== this.generation) return reasonMessage('stopped', prefix);
    if (this.paused(this.monotonic())) return reasonMessage('paused', prefix);
    let message;
    try {
      const { json } = await request(BALANCE_PATH, {
        apiKey: config.apiKey,
        apiSecret: config.apiSecret,
        fetchImpl: this.fetchImpl,
        now: this.now,
      });
      // `value`: the balance in EUR (a number).
      const raw = json?.value;
      const text =
        typeof raw === 'number' && Number.isFinite(raw) && Math.abs(raw) < 1e9
          ? `${raw.toFixed(2)} EUR`
          : '';
      this.refusedMark = undefined;
      this.lastIssue = undefined;
      this.pause.streak = 0;
      message = T.check.ok(text);
    } catch (err) {
      if (!(err instanceof SendError)) throw err;
      // A 401 of the account route is not a refusal for sending (a secondary
      // route): only a send, or the test button, decides.
      if (err.code !== 'refused') this.onFailure(err, config);
      if (err.code !== 'refused') message = reasonMessage(err.code, prefix);
      else if (this.isRefused(credentialsOf(config))) message = T.check.refused_blocked;
      else message = T.check.refused;
    }
    await this.save();
    this.publishStatus();
    return message;
  }

  // --- Status -------------------------------------------------------------------------

  currentStatus() {
    const c = this.config;
    if (!c) return undefined;
    const issue = BLOCKING.find((code) => c.issues.includes(code));
    if (issue) return { connected: false, message: T.status[issue] };
    if (this.isRefused(credentialsOf(c))) return { connected: false, message: T.status.refused };
    if (this.paused(this.monotonic())) {
      return {
        connected: false,
        message: T.status.paused(utcTime(this.pause.untilWall), this.pause.why),
      };
    }
    if (this.lastIssue) return { connected: false, message: T.status[this.lastIssue] };
    const message = { ...T.status.ready(c.maxPerDay) };
    for (const extra of [
      this.dataState === 'unreadable' && T.status.data_unreadable,
      this.dataState !== 'unreadable' && this.saveFailed && T.status.data_unwritable,
    ]) {
      if (!extra) continue;
      message.en += extra.en;
      message.fr += extra.fr;
    }
    return { connected: true, message };
  }

  /** One status at a time, the same one never twice, bounded in time. */
  publishStatus(state = this.currentStatus()) {
    if (!state || !this.running) return;
    const gen = this.generation;
    this.statusJob = this.statusJob.then(async () => {
      if (gen !== this.generation) return;
      const key = JSON.stringify(state);
      if (key === this.lastStatus) return;
      let timer;
      const late = new Promise((resolve) => {
        timer = this.timers.setTimeout(() => resolve('timeout'), STATUS_TIMEOUT);
      });
      try {
        const sent = Promise.resolve(
          this.gladys.setConnectionStatus(state.connected, state.message),
        );
        sent.catch(() => {});
        if ((await Promise.race([sent.then(() => 'ok'), late])) === 'ok') this.lastStatus = key;
        else this.logger.warn('Status not published in time');
      } catch (err) {
        this.logger.warn(`Status not published: ${err?.message ?? err}`);
      } finally {
        this.timers.clearTimeout(timer);
      }
    });
  }
}
