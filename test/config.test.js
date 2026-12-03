import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  credentialsOf,
  integerOption,
  normalizeConfig,
  validKey,
  validSecret,
  validSender,
} from '../src/config.js';

// Test values built at run time: never a credential in its real format in the source.
const KEY = ['ab', 'cd', 'ef', '12'].join('');
const SECRET = ['Secret', 'Value', '0099'].join('');

test('integer options: strict, bounded, defaults on anything else', () => {
  assert.equal(integerOption(50, 'max_sms_per_day'), 50);
  assert.equal(integerOption('50', 'max_sms_per_day'), 50);
  assert.equal(integerOption(0, 'max_sms_per_day'), 1);
  assert.equal(integerOption(-5, 'max_sms_per_day'), 1);
  assert.equal(integerOption(1e9, 'max_sms_per_day'), 200);
  assert.equal(integerOption('', 'max_sms_per_day'), 20, "'' is not 0");
  assert.equal(integerOption(null, 'max_sms_per_day'), 20);
  assert.equal(integerOption(2.5, 'max_sms_per_day'), 20, 'a decimal is refused');
  assert.equal(integerOption('2.5', 'max_parts'), 3);
  assert.equal(integerOption(NaN, 'max_parts'), 3);
  assert.equal(integerOption(11, 'max_parts'), 10);
});

test('key, secret and sender checks', () => {
  assert.ok(validKey(KEY));
  for (const bad of [
    'abc',
    'with space',
    'a:bcdefg',
    'line\nbreak',
    'clé-accentuée',
    'x'.repeat(65),
  ]) {
    assert.ok(!validKey(bad), bad);
  }
  assert.ok(validSecret(SECRET));
  assert.ok(validSecret('with:colon'));
  for (const bad of ['short', 'with space s', 'line\nbreak-x', 'é'.repeat(10), 'x'.repeat(201)]) {
    assert.ok(!validSecret(bad), JSON.stringify(bad));
  }
  for (const good of [
    'MyHouse',
    'Home2',
    'A',
    'My House',
    '+447700900123',
    '447700900123',
    '12345',
  ])
    assert.ok(validSender(good), good);
  for (const bad of ['', '123', 'TwelveLetter', '+0612345678', '+12', 'é-maison', 'a-b']) {
    assert.ok(!validSender(bad), bad);
  }
});

test('normalizeConfig: issues by code, never the value; the sender', () => {
  const c = normalizeConfig({
    api_key: ` ${KEY} `,
    api_secret: ` ${SECRET} `,
    recipients: '+33612345678',
  });
  assert.deepEqual(c.issues, []);
  assert.equal(c.apiKey, KEY);
  assert.equal(c.apiSecret, SECRET);
  assert.equal(c.sender, 'Gladys', 'empty: the default name');
  assert.deepEqual(c.recipients, ['+33612345678']);
  assert.equal(credentialsOf(c), `${KEY}\n${SECRET}`);
  assert.equal(normalizeConfig({ sender: '  ' }).sender, 'Gladys');
  assert.equal(normalizeConfig({ sender: '+447700900123' }).sender, '447700900123');
  assert.equal(normalizeConfig({ sender: ' My House ' }).sender, 'My House');
  const bad = normalizeConfig({
    api_key: 'bad key',
    api_secret: 'bad secret',
    sender: 'x-y',
    recipients: '0612345678',
  });
  assert.deepEqual(bad.issues.sort(), ['bad_key', 'bad_recipients', 'bad_secret', 'bad_sender']);
  assert.equal(bad.apiKey, '');
  assert.equal(bad.apiSecret, '');
  assert.equal(bad.sender, '');
  assert.deepEqual(normalizeConfig({}).issues.sort(), ['no_key', 'no_recipients', 'no_secret']);
  assert.equal(normalizeConfig({ accents: '__proto__' }).accents, 'keep');
});
