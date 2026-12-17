import assert from 'node:assert/strict';
import test from 'node:test';
import { countdownLabels, openRegistrationCloseAt, parseRememberedMode, phaseFor, splitRemainingMs } from './countdown.ts';

const target = '2027-02-05T08:00:00+07:00';

// Midnight in Bangkok is 17:00 UTC on the previous UTC date.
test('classifies the five phases at Bangkok midnight and at camp start', () => {
  const cases = [
    ['2027-02-03T16:59:59.999Z', 'countdown'],
    ['2027-02-03T17:00:00.000Z', 'tomorrow'],
    ['2027-02-04T16:59:59.999Z', 'tomorrow'],
    ['2027-02-04T17:00:00.000Z', 'today'],
    ['2027-02-05T00:59:59.999Z', 'today'],
    ['2027-02-05T01:00:00.000Z', 'arrived'],
    ['2027-02-05T16:59:59.999Z', 'arrived'],
    ['2027-02-05T17:00:00.000Z', 'started'],
  ];
  for (const [now, phase] of cases) {
    assert.equal(phaseFor(Date.parse(now), target), phase, now);
  }
});

// 23:59 Bangkok on 19 Dec is 16:59 UTC.
const close = '2026-12-19T23:59:00+07:00';

test('counts to the registration close until it passes, then to camp day', () => {
  assert.equal(phaseFor(Date.parse('2026-12-19T16:58:59.999Z'), target, close), 'registration');
  assert.equal(phaseFor(Date.parse('2026-12-19T16:59:00.000Z'), target, close), 'countdown');
  assert.equal(phaseFor(Date.parse('2026-12-19T16:58:59.999Z'), target, Date.parse(close)), 'registration');
  assert.equal(phaseFor(Date.parse('2026-12-19T16:58:59.999Z'), target, null), 'countdown');
  assert.equal(phaseFor(Date.parse('2027-02-05T01:00:00.000Z'), target, close), 'arrived');
});

test('offers the registration countdown only while an application can be made', () => {
  const now = Date.parse('2026-12-17T03:00:00Z');
  const open = { isOpen: true, currentCount: 36, maxCapacity: 40, registrationCloseAt: close };
  assert.equal(openRegistrationCloseAt(open, now), close);
  assert.equal(openRegistrationCloseAt({ ...open, currentCount: 40 }, now), null, 'full');
  assert.equal(openRegistrationCloseAt({ ...open, isOpen: false }, now), null, 'closed by staff or not open yet');
  assert.equal(openRegistrationCloseAt(open, Date.parse(close)), null, 'close time reached');
  assert.equal(openRegistrationCloseAt({ ...open, registrationCloseAt: '2026-12-19' }, now), null, 'not an instant');
  assert.equal(openRegistrationCloseAt({ isOpen: true, registrationCloseAt: close }, now), null, 'no capacity known');
});

test('splits a three-digit countdown and clamps past targets at zero', () => {
  assert.deepEqual(splitRemainingMs(123 * 86_400_000 + 65_432_001), {
    days: 123, hours: 18, minutes: 10, seconds: 33,
  });
  assert.equal(splitRemainingMs(1).seconds, 1);
  assert.deepEqual(splitRemainingMs(Date.parse(target) - Date.parse('2027-03-01T00:00:00Z')), {
    days: 0, hours: 0, minutes: 0, seconds: 0,
  });
});

test('formats the target in Bangkok with a Buddhist year even when the source date differs', () => {
  assert.deepEqual(countdownLabels('2027-02-04T20:00:00-05:00'), {
    weekday: 'ศุกร์', date: '5 ก.พ. 2570', time: '08:00',
  });
});

test('reads version 1 settings and discards malformed remembered settings', () => {
  for (const mode of ['hero', 'countdown']) {
    const entry = { v: 1, mode, campStartAt: target };
    assert.deepEqual(parseRememberedMode(JSON.stringify(entry)), entry);
  }
  const invalid = [
    null, '', '{', 'null', '[]', '{"v":1,"mode":"hero"}',
    JSON.stringify({ v: 2, mode: 'hero', campStartAt: target }),
    JSON.stringify({ v: 1, mode: 'other', campStartAt: target }),
    ...[123, '2027-02-05', '2027-02-05T08:00:00', '2027-02-30T08:00:00+07:00', '2027-02-05T24:00:00Z']
      .map((campStartAt) => JSON.stringify({ v: 1, mode: 'hero', campStartAt })),
  ];
  for (const raw of invalid) assert.equal(parseRememberedMode(raw), null, String(raw));
});

test('keeps a remembered registration close and drops a malformed one without losing the mode', () => {
  const entry = { v: 1, mode: 'countdown', campStartAt: target, registrationCloseAt: close };
  assert.deepEqual(parseRememberedMode(JSON.stringify(entry)), entry);
  for (const registrationCloseAt of [null, 123, '2026-12-19', '2026-12-32T23:59:00+07:00']) {
    assert.deepEqual(
      parseRememberedMode(JSON.stringify({ ...entry, registrationCloseAt })),
      { v: 1, mode: 'countdown', campStartAt: target },
      String(registrationCloseAt),
    );
  }
});
