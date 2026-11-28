import test from 'node:test';
import assert from 'node:assert/strict';
import { nextRuns, parseCron } from '../src/index.mjs';
import { assertCronError } from './helpers.mjs';

const exactVectors = [
  ['* * * * *', '2027-01-01T00:00:00Z', '2027-01-01T00:01:00.000Z'],
  ['* * * * *', '2027-01-01T00:00:00.500Z', '2027-01-01T00:01:00.000Z'],
  ['*/15 * * * *', '2027-01-01T00:00:00Z', '2027-01-01T00:15:00.000Z'],
  ['0 * * * *', '2027-01-01T00:00:00Z', '2027-01-01T01:00:00.000Z'],
  ['0 0 * * *', '2027-01-01T00:00:00Z', '2027-01-02T00:00:00.000Z'],
  ['0 0 * * *', '2026-12-31T23:59:59Z', '2027-01-01T00:00:00.000Z'],
  ['0 0 1 * *', '2027-01-01T00:00:00Z', '2027-02-01T00:00:00.000Z'],
  ['0 0 1 * *', '2027-01-31T23:59:59Z', '2027-02-01T00:00:00.000Z'],
  ['0 0 29 2 *', '2027-01-01T00:00:00Z', '2028-02-29T00:00:00.000Z'],
  ['0 0 29 2 *', '2028-02-29T00:00:00Z', '2032-02-29T00:00:00.000Z'],
  ['0 0 29 2 *', '2096-03-01T00:00:00Z', '2104-02-29T00:00:00.000Z'],
  ['0 0 30 4 *', '2027-01-01T00:00:00Z', '2027-04-30T00:00:00.000Z'],
  ['0 0 31 4 *', '2027-01-01T00:00:00Z', null],
  ['0 0 31 2 *', '2027-01-01T00:00:00Z', null],
  ['0 0 30 2 *', '2027-01-01T00:00:00Z', null],
  ['0 0 15 * *', '2027-01-14T00:00:00Z', '2027-01-15T00:00:00.000Z'],
  ['0 0 * * MON', '2027-01-01T00:00:00Z', '2027-01-04T00:00:00.000Z'],
  ['0 0 * * SUN', '2027-01-01T00:00:00Z', '2027-01-03T00:00:00.000Z'],
  ['0 0 * * 7', '2027-01-01T00:00:00Z', '2027-01-03T00:00:00.000Z'],
  ['0 0 * JAN MON', '2027-01-01T00:00:00Z', '2027-01-04T00:00:00.000Z'],
  ['0 0 15 * 1', '2027-01-01T00:00:00Z', '2027-01-04T00:00:00.000Z'],
  ['0 0 15 * 1', '2027-01-04T00:00:00Z', '2027-01-11T00:00:00.000Z'],
  ['0 0 15 * 1', '2027-01-11T00:00:00Z', '2027-01-15T00:00:00.000Z'],
  ['30 14 10 7 *', '2027-01-01T00:00:00Z', '2027-07-10T14:30:00.000Z'],
  ['0 0 31 12 *', '2027-01-01T00:00:00Z', '2027-12-31T00:00:00.000Z'],
  ['59 23 31 12 *', '2027-12-31T00:00:00Z', '2027-12-31T23:59:00.000Z']
];
for (const [expression, from, expected] of exactVectors) {
  test('next-run vector ' + expression + ' from ' + from, () => {
    const runs = nextRuns(expression, 1, from);
    if (expected === null) assert.equal(runs.length, 0);
    else assert.equal(runs[0], expected);
  });
}

for (const step of [1, 2, 3, 5, 6, 10, 12, 15, 20, 30]) {
  test('first minute step fire for step ' + step, () => {
    const expectedMinute = String(step).padStart(2, '0');
    assert.equal(nextRuns('*/' + step + ' * * * *', 1, '2027-01-01T00:00:00Z')[0], '2027-01-01T00:' + expectedMinute + ':00.000Z');
  });
}

for (const step of [1, 2, 3, 4, 6, 8, 12]) {
  test('first hour step fire for step ' + step, () => {
    const expectedHour = String(step).padStart(2, '0');
    assert.equal(nextRuns('0 */' + step + ' * * *', 1, '2027-01-01T00:00:00Z')[0], '2027-01-01T' + expectedHour + ':00:00.000Z');
  });
}

test('returns exact five-run fifteen-minute progression', () => {
  assert.deepEqual(nextRuns('*/15 9 * * *', 5, '2027-01-04T09:00:00Z'), [
    '2027-01-04T09:15:00.000Z',
    '2027-01-04T09:30:00.000Z',
    '2027-01-04T09:45:00.000Z',
    '2027-01-05T09:00:00.000Z',
    '2027-01-05T09:15:00.000Z'
  ]);
});

test('returns exact business-hours progression across a weekend', () => {
  assert.deepEqual(nextRuns('0 9 * * MON-FRI', 3, '2027-01-02T00:00:00Z'), [
    '2027-01-04T09:00:00.000Z',
    '2027-01-05T09:00:00.000Z',
    '2027-01-06T09:00:00.000Z'
  ]);
});

test('returns exact six-field seconds progression', () => {
  assert.deepEqual(nextRuns('*/20 * * * * *', 4, '2027-01-01T00:00:00Z', 'highFreq'), [
    '2027-01-01T00:00:20.000Z',
    '2027-01-01T00:00:40.000Z',
    '2027-01-01T00:01:00.000Z',
    '2027-01-01T00:01:20.000Z'
  ]);
});

test('returns exact fixed-second progression', () => {
  assert.deepEqual(nextRuns('5 0 * * * *', 2, '2027-01-01T00:00:00Z', 'highFreq'), [
    '2027-01-01T00:00:05.000Z',
    '2027-01-01T01:00:05.000Z'
  ]);
});

test('count zero returns an empty frozen array', () => {
  const runs = nextRuns('0 0 * * *', 0, '2027-01-01T00:00:00Z');
  assert.equal(runs.length, 0);
  assert.equal(Object.isFrozen(runs), true);
});

test('count cap is enforced', () => {
  assertCronError('CRONCAGE_COUNT_OUT_OF_RANGE', () => nextRuns('0 0 * * *', 1001, '2027-01-01T00:00:00Z'));
});

for (const count of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '2']) {
  test('invalid count is rejected ' + String(count), () => {
    assertCronError('CRONCAGE_COUNT_OUT_OF_RANGE', () => nextRuns('0 0 * * *', count, '2027-01-01T00:00:00Z'));
  });
}

for (const value of ['not-a-date', Number.NaN, Number.POSITIVE_INFINITY, {}, null]) {
  test('invalid fromDate is rejected ' + String(value), () => {
    assertCronError('CRONCAGE_INVALID_DATE', () => nextRuns('0 0 * * *', 1, value));
  });
}

test('horizon one excludes February 29 2028 from 2027', () => {
  assert.equal(nextRuns('0 0 29 2 *', 1, '2027-01-01T00:00:00Z', { horizonYears: 1 }).length, 0);
});

test('horizon two includes February 29 2028 from 2027', () => {
  assert.equal(nextRuns('0 0 29 2 *', 1, '2027-01-01T00:00:00Z', { horizonYears: 2 })[0], '2028-02-29T00:00:00.000Z');
});

test('large horizon finds far leap fire times without recursion', () => {
  assert.equal(nextRuns('0 0 29 2 *', 1, '2096-03-01T00:00:00Z', { horizonYears: 9 })[0], '2104-02-29T00:00:00.000Z');
});

test('nextRuns result is frozen', () => {
  assert.equal(Object.isFrozen(nextRuns('0 0 * * *', 2, '2027-01-01T00:00:00Z')), true);
});

test('DST spring nonexistent local time is skipped', () => {
  assert.deepEqual(nextRuns('30 2 * * *', 3, '2027-03-13T00:00:00Z', { timezone: 'America/New_York' }), [
    '2027-03-13T07:30:00.000Z',
    '2027-03-15T06:30:00.000Z',
    '2027-03-16T06:30:00.000Z'
  ]);
});

test('DST fall repeated local time uses first UTC occurrence once', () => {
  assert.deepEqual(nextRuns('30 1 * * *', 2, '2027-11-06T00:00:00Z', { timezone: 'America/New_York' }), [
    '2027-11-06T05:30:00.000Z',
    '2027-11-07T05:30:00.000Z'
  ]);
});

test('IANA zone converts local midnight to UTC', () => {
  assert.equal(nextRuns('0 0 * * *', 1, '2027-01-01T00:00:00Z', { timezone: 'America/New_York' })[0], '2027-01-01T05:00:00.000Z');
});

test('fixed UTC zone remains unchanged', () => {
  assert.equal(nextRuns('0 0 * * *', 1, '2027-01-01T00:00:00Z', { timezone: 'UTC' })[0], '2027-01-02T00:00:00.000Z');
});

test('non-DST IANA zone converts local midnight to UTC', () => {
  assert.equal(nextRuns('0 0 * * *', 1, '2027-01-01T00:00:00Z', { timezone: 'Africa/Abidjan' })[0], '2027-01-02T00:00:00.000Z');
});

test('Vixie union sequence covers both Mondays and fifteenths', () => {
  assert.deepEqual(nextRuns('0 0 15 * 1', 5, '2027-01-01T00:00:00Z'), [
    '2027-01-04T00:00:00.000Z',
    '2027-01-11T00:00:00.000Z',
    '2027-01-15T00:00:00.000Z',
    '2027-01-18T00:00:00.000Z',
    '2027-01-25T00:00:00.000Z'
  ]);
});

test('parse input and output remain independent frozen objects', () => {
  const parsed = parseCron('0 0 * * *');
  const runs = nextRuns('0 0 * * *', 1, '2027-01-01T00:00:00Z');
  assert.equal(Object.isFrozen(parsed), true);
  assert.equal(Object.isFrozen(runs), true);
  assert.notEqual(parsed.normalized, runs[0]);
});

test('spring gap skips only the nonexistent time and keeps later fires that day', () => {
  assert.deepEqual(nextRuns('30 2,3 * * *', 4, '2027-03-13T00:00:00Z', { timezone: 'America/New_York' }), [
    '2027-03-13T07:30:00.000Z',
    '2027-03-13T08:30:00.000Z',
    '2027-03-14T07:30:00.000Z',
    '2027-03-15T06:30:00.000Z'
  ]);
});

test('positive-offset ambiguous local time uses the first UTC occurrence', () => {
  assert.equal(nextRuns('30 2 * * *', 2, '2027-10-30T00:00:00Z', { timezone: 'Europe/Berlin' })[1], '2027-10-31T00:30:00.000Z');
  assert.equal(nextRuns('30 1 * * *', 2, '2027-10-30T00:00:00Z', { timezone: 'Europe/London' })[1], '2027-10-31T00:30:00.000Z');
});

test('fall repeated hour is collapsed to first occurrences without losing later hours', () => {
  assert.deepEqual(nextRuns('* * * * *', 4, '2027-11-07T05:58:00Z', { timezone: 'America/New_York' }), [
    '2027-11-07T05:59:00.000Z',
    '2027-11-07T07:00:00.000Z',
    '2027-11-07T07:01:00.000Z',
    '2027-11-07T07:02:00.000Z'
  ]);
});

test('horizon bounds the complete nextRuns window rather than resetting per run', () => {
  assert.deepEqual(nextRuns('0 0 1 1 *', 5, '2027-01-01T00:00:00Z', { horizonYears: 1 }), [
    '2028-01-01T00:00:00.000Z'
  ]);
  assert.equal(nextRuns('0 0 1 * *', 20, '2027-01-01T00:00:00Z', { horizonYears: 1 }).length <= 12, true);
});

test('leap-year calendar anniversary horizon includes March 1 after a leap day', () => {
  assert.deepEqual(nextRuns('0 12 1 3 *', 1, '2023-03-01T12:00:00.001Z', { horizonYears: 1, timezone: 'UTC' }), [
    '2024-03-01T12:00:00.000Z'
  ]);
});

test('positive extreme Date boundary stays valid and zoned scans never throw', () => {
  const maxTimestamp = 8640000000000000;
  assert.deepEqual(nextRuns('0 0 * * *', 1, maxTimestamp - 1000, { timezone: 'UTC' }), [
    '+275760-09-13T00:00:00.000Z'
  ]);
  assert.doesNotThrow(() => nextRuns('0 0 * * *', 2, maxTimestamp - 1000, { timezone: 'America/New_York' }));
  assert.doesNotThrow(() => nextRuns('0 0 * * *', 1, maxTimestamp, { timezone: 'America/New_York' }));
});

test('negative extreme Date boundary zoned scans never throw', () => {
  const minTimestamp = -8640000000000000;
  assert.doesNotThrow(() => nextRuns('0 0 * * *', 1, minTimestamp, { timezone: 'America/New_York' }));
  assert.doesNotThrow(() => nextRuns('0 0 * * *', 1, minTimestamp + 999.5, { timezone: 'America/New_York' }));
});

test('dense seasonal scan near the positive Date boundary stays bounded', () => {
  const maxTimestamp = 8640000000000000;
  const originalFormatToParts = Intl.DateTimeFormat.prototype.formatToParts;
  let timezoneConversions = 0;
  Intl.DateTimeFormat.prototype.formatToParts = function patchedFormatToParts(...args) {
    timezoneConversions += 1;
    assert.ok(timezoneConversions <= 32, 'dense seasonal boundary scan performed unbounded timezone conversions');
    return Reflect.apply(originalFormatToParts, this, args);
  };
  const started = performance.now();
  let runs;
  try {
    runs = nextRuns('* * * * 1-3 *', 1, maxTimestamp - 3600000, {
      policy: 'highFreq',
      horizonYears: 20,
      timezone: 'America/New_York'
    });
  } finally {
    Intl.DateTimeFormat.prototype.formatToParts = originalFormatToParts;
  }
  const elapsed = performance.now() - started;
  assert.deepEqual(runs, []);
  assert.ok(timezoneConversions <= 32, 'dense seasonal boundary scan used ' + timezoneConversions + ' timezone conversions');
  assert.ok(elapsed < 1000, 'dense seasonal boundary scan took ' + elapsed + 'ms');
});
