import test from 'node:test';
import assert from 'node:assert/strict';
import { auditCron, estimateFrequency, isSafeCron } from '../src/index.mjs';

const fixedCases = [
  ['* * * * *', 60, 60, 1440, 1440],
  ['*/5 * * * *', 300, 12, 288, 288],
  ['*/15 * * * *', 900, 4, 96, 96],
  ['0 * * * *', 3600, 1, 24, 24],
  ['0 0 * * *', 86400, 1, 1, 1],
  ['0,30 * * * *', 1800, 2, 48, 48],
  ['0,15,30,45 * * * *', 900, 4, 96, 96],
  ['0 0 * * 1', 604800, 1, 1, 1],
  ['0 0 1 * *', 2419200, 1, 1, 1],
  ['0 0 31 * *', 2678400, 1, 1, 1],
  ['0 0 29 2 *', 126230400, 1, 1, 1],
  ['59 23,0 * * *', 3600, 1, 2, 2],
  ['30 6 * * *', 86400, 1, 1, 1],
  ['30 6 * * MON-FRI', 86400, 1, 1, 1]
];
for (const [expression, minInterval, maxHour, maxDay, timesPerDay] of fixedCases) {
  test('exact frequency vector ' + expression, () => {
    const frequency = estimateFrequency(expression);
    assert.equal(frequency.minIntervalSeconds, minInterval);
    assert.equal(frequency.maxRunsPerHour, maxHour);
    assert.equal(frequency.maxRunsPerDay, maxDay);
    assert.equal(frequency.timesPerDay, timesPerDay);
    assert.equal(frequency.possible, true);
  });
}

for (const step of [1, 2, 3, 5, 6, 10, 12, 15, 20, 30]) {
  test('minute step ' + step + ' has exact divisor frequency', () => {
    const frequency = estimateFrequency('*/' + step + ' * * * *');
    assert.equal(frequency.minIntervalSeconds, step * 60);
    assert.equal(frequency.maxRunsPerHour, 60 / step);
    assert.equal(frequency.maxRunsPerDay, 1440 / step);
  });
}

for (const step of [1, 2, 3, 4, 6, 8, 12]) {
  test('hour step ' + step + ' has exact daily frequency', () => {
    const frequency = estimateFrequency('0 */' + step + ' * * *');
    assert.equal(frequency.minIntervalSeconds, step * 3600);
    assert.equal(frequency.maxRunsPerHour, step === 1 ? 1 : 1);
    assert.equal(frequency.maxRunsPerDay, 24 / step);
  });
}

for (const step of [1, 2, 5, 6, 10, 15, 20, 30]) {
  test('seconds step ' + step + ' has exact high-frequency metrics', () => {
    const frequency = estimateFrequency('*/' + step + ' * * * * *', 'highFreq');
    assert.equal(frequency.minIntervalSeconds, step);
    assert.equal(frequency.maxRunsPerHour, 3600 / step);
    assert.equal(frequency.maxRunsPerDay, 86400 / step);
  });
}

test('every-second six-field cron has exact maximum density', () => {
  const frequency = estimateFrequency('* * * * * *', 'highFreq');
  assert.equal(frequency.minIntervalSeconds, 1);
  assert.equal(frequency.maxRunsPerHour, 3600);
  assert.equal(frequency.maxRunsPerDay, 86400);
  assert.equal(frequency.timesPerDay, 86400);
});

test('burst minute list evasion is measured exactly', () => {
  const minuteList = Array.from({ length: 21 }, (unused, index) => index).join(',');
  const frequency = estimateFrequency(minuteList + ' * * * *');
  assert.equal(frequency.minIntervalSeconds, 60);
  assert.equal(frequency.maxRunsPerHour, 21);
  assert.equal(frequency.maxRunsPerDay, 504);
});

test('impossible February 31 has zero frequency', () => {
  const frequency = estimateFrequency('0 0 31 2 *');
  assert.equal(frequency.possible, false);
  assert.equal(frequency.minIntervalSeconds, null);
  assert.equal(frequency.maxRunsPerHour, 0);
  assert.equal(frequency.maxRunsPerDay, 0);
});

test('impossible February 30 has zero frequency', () => {
  const frequency = estimateFrequency('0 0 30 2 *');
  assert.equal(frequency.possible, false);
});

test('impossible April 31 has zero frequency', () => {
  const frequency = estimateFrequency('0 0 31 4 *');
  assert.equal(frequency.possible, false);
});

test('April 30 is possible', () => {
  const frequency = estimateFrequency('0 0 30 4 *');
  assert.equal(frequency.possible, true);
});

test('February 29 is possible in the Gregorian cycle', () => {
  const frequency = estimateFrequency('0 0 29 2 *');
  assert.equal(frequency.possible, true);
  assert.equal(frequency.activeDaysPer400Years, 97);
});

test('Vixie union broadens restricted day fields in frequency analysis', () => {
  const frequency = estimateFrequency('0 0 15 * 1');
  assert.equal(frequency.possible, true);
  assert.equal(frequency.activeDateMinGapDays, 1);
});

test('weekday-only schedule has a seven day minimum gap for one weekday', () => {
  const frequency = estimateFrequency('0 0 * * MON');
  assert.equal(frequency.activeDateMinGapDays, 7);
});

test('adjacent weekend weekdays can produce consecutive active dates', () => {
  const frequency = estimateFrequency('0 0 * * SAT,SUN');
  assert.equal(frequency.activeDateMinGapDays, 1);
});

test('frequency result is deeply frozen', () => {
  const frequency = estimateFrequency('0 0 * * *');
  assert.equal(Object.isFrozen(frequency), true);
  assert.throws(() => {
    frequency.minIntervalSeconds = 1;
  }, TypeError);
});

const strictBlocked = [
  '* * * * *',
  '*/1 * * * *',
  '*/4 * * * *',
  '0,1,2,3,4,5,6,7,8,9,10,11,12 * * * *',
  '* 0 * * *',
  '0-30/2 * * * *'
];
for (const expression of strictBlocked) {
  test('strict policy blocks runaway schedule ' + expression, () => {
    const report = auditCron(expression, { from: '2027-01-01T00:00:00Z' });
    assert.equal(report.safe, false);
    assert.equal(report.findings.some((finding) => (
      finding.code === 'CRONCAGE_FREQUENCY_TOO_HIGH' ||
      finding.code === 'CRONCAGE_TOO_MANY_RUNS_PER_HOUR' ||
      finding.code === 'CRONCAGE_TOO_MANY_RUNS_PER_DAY'
    )), true);
    assert.equal(isSafeCron(expression), false);
  });
}

const strictAllowed = [
  '*/5 * * * *',
  '0 * * * *',
  '0 0 * * *',
  '15 3 * * MON',
  '30 4 1 * *',
  '45 23 31 12 *'
];
for (const expression of strictAllowed) {
  test('strict policy accepts bounded schedule ' + expression, () => {
    const report = auditCron(expression, { from: '2027-01-01T00:00:00Z' });
    assert.equal(report.safe, true);
  });
}

test('saas policy blocks ten minute cadence', () => {
  const report = auditCron('*/10 * * * *', { policy: 'saas', from: '2027-01-01T00:00:00Z' });
  assert.equal(report.safe, false);
  assert.equal(report.findings.some((finding) => finding.code === 'CRONCAGE_FREQUENCY_TOO_HIGH'), true);
});

test('saas policy accepts fifteen minute cadence', () => {
  const report = auditCron('*/15 * * * *', { policy: 'saas', from: '2027-01-01T00:00:00Z' });
  assert.equal(report.safe, true);
});

test('ci policy blocks hourly frequency by rolling-hour cap', () => {
  const report = auditCron('0,30 * * * *', { policy: 'ci', from: '2027-01-01T00:00:00Z' });
  assert.equal(report.safe, false);
  assert.equal(report.findings.some((finding) => finding.code === 'CRONCAGE_FREQUENCY_TOO_HIGH' || finding.code === 'CRONCAGE_TOO_MANY_RUNS_PER_HOUR'), true);
});

test('highFreq policy accepts ten second cadence', () => {
  const report = auditCron('*/10 * * * * *', { policy: 'highFreq', from: '2027-01-01T00:00:00Z' });
  assert.equal(report.safe, true);
});

test('highFreq policy blocks five second cadence', () => {
  const report = auditCron('*/5 * * * * *', { policy: 'highFreq', from: '2027-01-01T00:00:00Z' });
  assert.equal(report.safe, false);
});

test('minute list wraparound across the hour boundary is measured exactly', () => {
  const frequency = estimateFrequency('59,0 * * * *');
  assert.equal(frequency.minIntervalSeconds, 60);
  assert.equal(frequency.maxRunsPerHour, 2);
});

test('redundant complementary steps collapse to full minute density', () => {
  for (const expression of ['*/1 * * * *', '0-59/1 * * * *', '0-59/2,1-59/2 * * * *']) {
    const frequency = estimateFrequency(expression);
    assert.equal(frequency.minIntervalSeconds, 60);
    assert.equal(frequency.maxRunsPerHour, 60);
    assert.equal(frequency.maxRunsPerDay, 1440);
  }
});

test('month and year boundary fire times do not hide a one minute interval', () => {
  const frequency = estimateFrequency('59,0 23,0 31,1 12,1 *');
  assert.equal(frequency.minIntervalSeconds, 60);
  assert.equal(frequency.activeDateMinGapDays, 1);
});

test('second list wraparound across the minute boundary is measured exactly', () => {
  const frequency = estimateFrequency('59,0 * * * * *', 'highFreq');
  assert.equal(frequency.minIntervalSeconds, 1);
  assert.equal(frequency.maxRunsPerHour, 120);
});

test('February twenty-ninth or Monday remains reachable through Monday union semantics', () => {
  const frequency = estimateFrequency('0 0 29 2 1');
  assert.equal(frequency.possible, true);
  assert.equal(frequency.activeDateMinGapDays, 1);
});
