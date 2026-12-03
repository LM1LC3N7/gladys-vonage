import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PhoneError, mask, normalizePhone, parseRecipients } from '../src/phone.js';

test('international numbers become E.164 with +', () => {
  for (const [input, expected] of [
    ['+33 6 12 34 56 78', '+33612345678'],
    ['0033612345678', '+33612345678'],
    ['+44 7700 900123', '+447700900123'],
    ['+61 (4) 11-111-111', '+61411111111'],
    ['+1.415.555.0100', '+14155550100'],
    ['00 262 692 12 34 56', '+262692123456'],
  ]) {
    assert.equal(normalizePhone(input), expected, input);
  }
});

test('national numbers, short codes, letters and odd forms are refused, masked', () => {
  for (const [input, code] of [
    ['06 12 34 56 78', 'national'],
    ['0412 345 678', 'national'],
    ['+1234567', 'invalid'],
    ['+1234567890123456', 'invalid'],
    ['+0612345678', 'invalid'],
    ['000612345678', 'invalid'],
    ['33612345678', 'invalid'],
    ['+33 6 12 AB 56 78', 'invalid'],
    ['', 'invalid'],
    ['+'.repeat(30), 'invalid'],
  ]) {
    assert.throws(
      () => normalizePhone(input),
      (err) => {
        assert.ok(err instanceof PhoneError, input);
        assert.equal(err.code, code, input);
        assert.doesNotMatch(err.message + err.masked, /12345|3456/);
        return true;
      },
    );
  }
  assert.throws(() => normalizePhone(42), { code: 'invalid' });
});

test('mask keeps 3 digits and the last 2', () => {
  assert.equal(mask('+33612345678'), '+336******78');
  assert.equal(mask('12'), '***');
  assert.equal(mask(undefined), '***');
});

test('a list: separators, duplicates, at most 10', () => {
  assert.deepEqual(parseRecipients('+33612345678; 0033612345678,\n+447700900123'), [
    '+33612345678',
    '+447700900123',
  ]);
  assert.deepEqual(parseRecipients(undefined), []);
  assert.deepEqual(parseRecipients(' , ;'), []);
  const eleven = Array.from({ length: 11 }, (_, i) => `+3361234560${i}`.slice(0, 13)).join(',');
  assert.throws(() => parseRecipients(eleven), { code: 'too_many' });
  assert.throws(() => parseRecipients(Array(50).fill('+33612345678').join(',')), {
    code: 'too_many',
  });
  assert.throws(() => parseRecipients('+33612345678, 0612345678'), { code: 'national' });
  assert.throws(() => parseRecipients(5), { code: 'invalid' });
});
