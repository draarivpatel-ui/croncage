import test from 'node:test';
import assert from 'node:assert/strict';
import { auditCron, createCronPolicy, estimateFrequency, nextRuns, normalizeCron, parseCron } from '../src/index.mjs';
import { assertCronError, cronErrorCode } from './helpers.mjs';

test('six-field cron is rejected by the strict preset', () => {
  assertCronError('CRONCAGE_SECONDS_FIELD_DISABLED', () => parseCron('0 0 0 * * *'));
});

test('six-field cron parses as seconds first when enabled', () => {
  const parsed = parseCron('5 4 3 2 1 6', 'highFreq');
  assert.equal(parsed.hasSeconds, true);
  assert.deepEqual(parsed.fields.second.values, [5]);
  assert.deepEqual(parsed.fields.minute.values, [4]);
  assert.deepEqual(parsed.fields.hour.values, [3]);
  assert.deepEqual(parsed.fields.dayOfMonth.values, [2]);
  assert.deepEqual(parsed.fields.month.values, [1]);
  assert.deepEqual(parsed.fields.dayOfWeek.values, [6]);
});

for (let second = 0; second < 60; second += 10) {
  test('six-field ordering remains stable at second ' + second, () => {
    const parsed = parseCron(second + ' 30 12 15 6 3', 'highFreq');
    assert.deepEqual(parsed.fields.second.values, [second]);
    assert.deepEqual(parsed.fields.minute.values, [30]);
  });
}

test('@reboot is rejected by default', () => {
  assertCronError('CRONCAGE_REBOOT_DISABLED', () => parseCron('@reboot'));
});

test('@reboot parses only when explicitly enabled', () => {
  const parsed = parseCron('@reboot', { allowReboot: true });
  assert.equal(parsed.type, 'reboot');
  assert.equal(parsed.normalized, '@reboot');
});

test('@reboot has no deterministic next run', () => {
  assertCronError('CRONCAGE_REBOOT_NOT_SCHEDULABLE', () => nextRuns('@reboot', 1, '2027-01-01T00:00:00Z', { allowReboot: true }));
});

test('@reboot frequency is explicitly empty', () => {
  const frequency = estimateFrequency('@reboot', { allowReboot: true });
  assert.equal(frequency.reboot, true);
  assert.equal(frequency.possible, false);
  assert.equal(frequency.minIntervalSeconds, null);
});

test('@reboot audit is advisory when explicitly enabled', () => {
  const report = auditCron('@reboot', { allowReboot: true, from: '2027-01-01T00:00:00Z' });
  assert.equal(report.safe, true);
  assert.equal(report.findings.some((finding) => finding.code === 'CRONCAGE_REBOOT_ENABLED'), true);
});

const quartzCases = [
  ['0 0 L * ?', '0 0 L * ?', 'lastDayOfMonth'],
  ['0 0 LW * ?', '0 0 LW * ?', 'lastWeekdayOfMonth'],
  ['0 0 15W * ?', '0 0 15W * ?', 'nearestWeekday'],
  ['0 0 ? * 5#3', '0 0 ? * 5#3', 'nthWeekdayOfMonth'],
  ['0 0 ? * 5L', '0 0 ? * 5L', 'lastWeekdayOfWeek'],
  ['0 0 ? * L', '0 0 ? * 7', 'values']
];
for (const [input, normalized, kind] of quartzCases) {
  test('rejects Quartz form by default ' + input, () => {
    assertCronError('CRONCAGE_QUARTZ_MODIFIER_DISABLED', () => parseCron(input));
  });
  test('accepts Quartz form when enabled ' + input, () => {
    const parsed = parseCron(input, { allowQuartz: true });
    assert.equal(parsed.normalized, normalized);
    assert.equal(parsed.dialect, 'quartz');
    const field = input.includes('? *') || input.includes('#') || input.endsWith('5L') ? parsed.fields.dayOfWeek : parsed.fields.dayOfMonth;
    assert.equal(field.kind, kind);
  });
}

const invalidQuartz = [
  '0 0 LL * ?',
  '0 0 32W * ?',
  '0 0 0W * ?',
  '0 0 W * ?',
  '0 0 ? * 8#3',
  '0 0 ? * 5#0',
  '0 0 ? * 5#6',
  '0 0 ? * 5##3',
  '0 0 ? * 5LL',
  '0 0 ? * #3',
  '0 0 ? * 0#1',
  '0 0 L,15 * ?',
  '0 0 ? * 5L,6'
];
for (const input of invalidQuartz) {
  test('rejects invalid Quartz form ' + input, () => {
    assert.throws(() => parseCron(input, { allowQuartz: true }), /./);
  });
}

const quartzNextRunCases = [
  ['0 0 L * ?', '2027-01-01T00:00:00Z', '2027-01-31T00:00:00.000Z'],
  ['0 0 LW * ?', '2027-04-01T00:00:00Z', '2027-04-30T00:00:00.000Z'],
  ['0 0 15W * ?', '2027-05-01T00:00:00Z', '2027-05-14T00:00:00.000Z'],
  ['0 0 1W * ?', '2027-05-01T00:00:00Z', '2027-05-03T00:00:00.000Z'],
  ['0 0 ? * 5#3', '2027-01-01T00:00:00Z', '2027-01-21T00:00:00.000Z'],
  ['0 0 ? * 5L', '2027-01-01T00:00:00Z', '2027-01-28T00:00:00.000Z'],
  ['0 0 ? * 6#2', '2027-01-01T00:00:00Z', '2027-01-08T00:00:00.000Z'],
  ['0 0 ? * 1#1', '2027-01-01T00:00:00Z', '2027-01-03T00:00:00.000Z']
];
for (const [expression, from, expected] of quartzNextRunCases) {
  test('computes Quartz next run for ' + expression, () => {
    assert.equal(nextRuns(expression, 1, from, { allowQuartz: true })[0], expected);
  });
}

test('question mark is unspecified rather than restricted', () => {
  const parsed = parseCron('0 0 ? * 1', { allowQuartz: true });
  assert.equal(parsed.fields.dayOfMonth.unspecified, true);
  assert.equal(parsed.domRestricted, false);
  assert.equal(parsed.dowRestricted, true);
});

test('Quartz audit records explicit dialect enablement', () => {
  const report = auditCron('0 0 L * ?', { allowQuartz: true, from: '2027-01-01T00:00:00Z' });
  assert.equal(report.valid, true);
  assert.equal(report.findings.some((finding) => finding.code === 'CRONCAGE_QUARTZ_ENABLED'), true);
});

test('reverse minute range is rejected by default', () => {
  assertCronError('CRONCAGE_REVERSE_RANGE', () => parseCron('50-10 * * * *'));
});

test('reverse minute range can be enabled explicitly', () => {
  const parsed = parseCron('50-10 * * * *', { allowWraparoundRanges: true });
  assert.equal(parsed.fields.minute.values.length, 21);
  assert.equal(parsed.fields.minute.values.includes(50), true);
  assert.equal(parsed.fields.minute.values.includes(10), true);
});

test('wraparound weekday range handles Sunday once', () => {
  const parsed = parseCron('0 0 * * 5-2', { allowWraparoundRanges: true });
  assert.deepEqual(parsed.fields.dayOfWeek.values, [0, 1, 2, 5, 6]);
});

test('weekday range ending at 7 includes Sunday', () => {
  const parsed = parseCron('0 0 * * 5-7');
  assert.deepEqual(parsed.fields.dayOfWeek.values, [0, 5, 6]);
  assert.equal(parsed.normalized, '0 0 * * 5-7');
});

test('weekend range SAT-SUN requires wraparound permission', () => {
  assertCronError('CRONCAGE_REVERSE_RANGE', () => parseCron('0 0 * * SAT-SUN'));
});

test('invalid timezone names are rejected in policy creation', () => {
  assert.equal(cronErrorCode(() => createCronPolicy({ timezone: 'Not/AZone' })), 'CRONCAGE_POLICY_INVALID');
  assert.equal(cronErrorCode(() => createCronPolicy({ timezone: '../UTC' })), 'CRONCAGE_POLICY_INVALID');
});

test('valid IANA timezone names are accepted', () => {
  assert.equal(createCronPolicy({ timezone: 'UTC' }).timezone, 'UTC');
  assert.equal(createCronPolicy({ timezone: 'America/New_York' }).timezone, 'America/New_York');
});

test('unknown policy preset is rejected', () => {
  assert.equal(cronErrorCode(() => parseCron('0 0 * * *', 'missing')), 'CRONCAGE_INVALID_OPTIONS');
});

for (const [expression, expected] of [
  ['0 0 * * SUN', '0 0 * * 0'],
  ['0 0 * * 7', '0 0 * * 0'],
  ['0 0 * * sun', '0 0 * * 0'],
  ['0 0 1 jan *', '0 0 1 1 *'],
  ['0 0 1 DEC SAT', '0 0 1 12 6']
]) {
  test('dialect normalization case ' + expression, () => {
    assert.equal(normalizeCron(expression), expected);
  });
}

test('31W skips months that never reach day 31', () => {
  assert.deepEqual(nextRuns('0 0 31W * ?', 2, '2027-04-01T00:00:00Z', { allowQuartz: true }), [
    '2027-05-31T00:00:00.000Z',
    '2027-07-30T00:00:00.000Z'
  ]);
});

test('Quartz modifier dialect rejects two restricted day fields', () => {
  assertCronError('CRONCAGE_QUARTZ_MODIFIER_INVALID', () => parseCron('0 0 15W * 1', { allowQuartz: true }));
});

test('Quartz numeric day-of-week uses Sunday one through Saturday seven', () => {
  assert.deepEqual(parseCron('0 0 ? * 2', { allowQuartz: true }).fields.dayOfWeek.values, [1]);
  assert.deepEqual(parseCron('0 0 ? * 2-6', { allowQuartz: true }).fields.dayOfWeek.values, [1, 2, 3, 4, 5]);
  assert.equal(nextRuns('0 0 ? * 2', 1, '2027-01-01T00:00:00Z', { allowQuartz: true })[0], '2027-01-04T00:00:00.000Z');
  assert.equal(nextRuns('0 0 ? * 6#3', 1, '2027-01-01T00:00:00Z', { allowQuartz: true })[0], '2027-01-15T00:00:00.000Z');
});

test('Quartz named weekday canonical form uses Quartz numbering', () => {
  assert.equal(normalizeCron('0 0 ? * FRI#3', { allowQuartz: true }), '0 0 ? * 6#3');
});
