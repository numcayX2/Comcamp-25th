import assert from 'node:assert/strict';
import test from 'node:test';
import { countdownLabels, parseRememberedMode, phaseFor, splitRemainingMs } from './countdown.ts';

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
