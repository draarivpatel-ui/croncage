import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CODE,
  CRONCAGE_POLICIES,
  CRONCAGE_SEVERITY,
  CronCageError,
  auditCron,
  createCronPolicy,
  getPolicy,
  isSafeCron,
  neutralizeTerminal,
  parseCron,
  suggestJitteredCron,
  validateCron
} from '../src/index.mjs';
import { assertCronError, cronErrorCode } from './helpers.mjs';

const presetExpectations = {
  strict: { allowSeconds: false, minIntervalSeconds: 300, maxRunsPerHour: 12, maxRunsPerDay: 288 },
  saas: { allowSeconds: false, minIntervalSeconds: 900, maxRunsPerHour: 4, maxRunsPerDay: 96 },
  ci: { allowSeconds: false, minIntervalSeconds: 3600, maxRunsPerHour: 1, maxRunsPerDay: 24 },
  highFreq: { allowSeconds: true, minIntervalSeconds: 10, maxRunsPerHour: 360, maxRunsPerDay: 8640 }
};
for (const [name, expected] of Object.entries(presetExpectations)) {
  test('preset ' + name + ' has required frequency policy', () => {
    const policy = getPolicy(name);
    assert.equal(policy.allowSeconds, expected.allowSeconds);
    assert.equal(policy.minIntervalSeconds, expected.minIntervalSeconds);
    assert.equal(policy.maxRunsPerHour, expected.maxRunsPerHour);
    assert.equal(policy.maxRunsPerDay, expected.maxRunsPerDay);
    assert.equal(policy.allowReboot, false);
    assert.equal(policy.allowQuartz, false);
    assert.equal(policy.allowImpossibleDates, false);
    assert.equal(Object.isFrozen(policy), true);
  });
}

test('all public presets are present exactly once', () => {
  assert.deepEqual(Object.keys(CRONCAGE_POLICIES).sort(), ['ci', 'highFreq', 'saas', 'strict']);
});

test('custom policy copies and freezes values', () => {
  const input = { minIntervalSeconds: 600, maxRunsPerHour: 2 };
  const policy = createCronPolicy(input, 'saas');
  assert.equal(policy.minIntervalSeconds, 600);
  assert.equal(policy.maxRunsPerHour, 2);
  assert.equal(Object.isFrozen(policy), true);
  assert.equal(Object.isFrozen(input), false);
});

test('policy override object is not frozen or mutated', () => {
  const input = { minIntervalSeconds: 600 };
  const before = JSON.stringify(input);
  createCronPolicy(input);
  assert.equal(JSON.stringify(input), before);
  assert.equal(Object.isFrozen(input), false);
});

test('unknown policy keys are rejected', () => {
  assert.equal(cronErrorCode(() => createCronPolicy({ noSuchOption: true })), 'CRONCAGE_POLICY_INVALID');
});

test('inherited policy keys are rejected', () => {
  const inherited = Object.create({ minIntervalSeconds: 900 });
  assert.equal(cronErrorCode(() => createCronPolicy(inherited)), 'CRONCAGE_POLICY_INVALID');
});

test('prototype pollution keys in policy overrides are rejected', () => {
  const malicious = JSON.parse('{"__proto__":{"polluted":true},"allowSeconds":true}');
  assert.equal(cronErrorCode(() => createCronPolicy(malicious)), 'CRONCAGE_POLICY_INVALID');
  assert.equal({}.polluted, undefined);
});

const invalidPolicyValues = [
  ['allowSeconds', 'yes'],
  ['allowMacros', 1],
  ['minIntervalSeconds', -1],
  ['minIntervalSeconds', 1.5],
  ['maxRunsPerHour', 0],
  ['maxRunsPerDay', 0],
  ['horizonYears', 0],
  ['horizonYears', 21],
  ['maxExpressionLength', 7],
  ['maxFieldLength', 7],
  ['maxListItems', 1],
  ['maxNextRuns', 0],
  ['maxFindings', -1],
  ['timezone', 'Bad/Zone']
];
for (const [key, value] of invalidPolicyValues) {
  test('invalid policy value is rejected for ' + key, () => {
    assert.equal(cronErrorCode(() => createCronPolicy({ [key]: value })), 'CRONCAGE_POLICY_INVALID');
  });
}

test('maxFindings zero fails closed when a finding exists', () => {
  const report = auditCron('* * * * *', { maxFindings: 0, from: '2027-01-01T00:00:00Z' });
  assert.equal(report.safe, false);
  assert.equal(report.findings[0].code, 'CRONCAGE_FINDINGS_CAP');
  assert.equal(report.findings[0].severity, 'critical');
});

test('maxFindings zero does not mean unlimited', () => {
  const report = auditCron('* * * * *', { maxFindings: 0, from: '2027-01-01T00:00:00Z' });
  assert.equal(report.findings.length, 1);
});

test('maxFindings one caps subsequent inspection', () => {
  const report = auditCron('* * * * *', { maxFindings: 1, from: '2027-01-01T00:00:00Z' });
  assert.equal(report.findings.length, 2);
  assert.equal(report.findings[1].code, 'CRONCAGE_FINDINGS_CAP');
  assert.equal(report.safe, false);
});

test('clean sparse schedule with zero finding cap has no hidden failure', () => {
  const report = auditCron('15 3 * * *', { maxFindings: 0, from: '2027-01-01T00:00:00Z' });
  assert.equal(report.findings.length, 0);
  assert.equal(report.safe, true);
});

test('audit report is deeply frozen', () => {
  const report = auditCron('0 0 * * *', { from: '2027-01-01T00:00:00Z' });
  assert.equal(Object.isFrozen(report), true);
  assert.equal(Object.isFrozen(report.findings), true);
  assert.equal(Object.isFrozen(report.summary), true);
  assert.equal(Object.isFrozen(report.frequency), true);
  assert.equal(Object.isFrozen(report.policy), true);
  if (report.findings[0]) assert.equal(Object.isFrozen(report.findings[0]), true);
});

test('audit does not freeze caller-owned options object', () => {
  const options = { policy: 'saas', from: '2027-01-01T00:00:00Z' };
  auditCron('0 0 * * *', options);
  assert.equal(Object.isFrozen(options), false);
});

test('audit of invalid syntax returns critical report instead of throwing', () => {
  const report = auditCron('bad input');
  assert.equal(report.valid, false);
  assert.equal(report.safe, false);
  assert.equal(report.verdict, 'fail');
  assert.equal(report.summary.critical, 1);
});

test('audit of injection returns critical report', () => {
  const report = auditCron('0 0 * * *\necho hi');
  assert.equal(report.valid, false);
  assert.equal(report.safe, false);
  assert.equal(report.findings[0].severity, 'critical');
});

test('thundering herd top-of-hour finding includes jitter suggestion', () => {
  const report = auditCron('0 * * * *', { from: '2027-01-01T00:00:00Z' });
  const finding = report.findings.find((item) => item.code === 'CRONCAGE_THUNDERING_HERD');
  assert.equal(Boolean(finding), true);
  assert.equal(finding.severity, 'low');
  assert.equal(typeof finding.detail.jittered, 'string');
  assert.notEqual(finding.detail.jittered.split(' ')[0], '0');
});

test('thundering herd midnight finding is labeled midnight', () => {
  const report = auditCron('0 0 * * *', { from: '2027-01-01T00:00:00Z' });
  const finding = report.findings.find((item) => item.code === 'CRONCAGE_THUNDERING_HERD');
  assert.equal(finding.detail.alignment, 'midnight');
});

test('thundering herd advisory can be disabled', () => {
  const report = auditCron('0 0 * * *', { thunderingHerdAdvisory: false, from: '2027-01-01T00:00:00Z' });
  assert.equal(report.findings.some((finding) => finding.code === 'CRONCAGE_THUNDERING_HERD'), false);
});

test('DOM and DOW union ambiguity is reported', () => {
  const report = auditCron('0 0 15 * 1', { from: '2027-01-01T00:00:00Z' });
  assert.equal(report.findings.some((finding) => finding.code === 'CRONCAGE_DOM_DOW_UNION'), true);
  assert.equal(report.safe, true);
});

test('structurally impossible dates are high severity by default', () => {
  for (const expression of ['0 0 31 2 *', '0 0 30 2 *', '0 0 31 4 *', '0 0 31 6 *', '0 0 31 9 *', '0 0 31 11 *']) {
    const report = auditCron(expression, { from: '2027-01-01T00:00:00Z' });
    assert.equal(report.safe, false);
    assert.equal(report.findings.some((finding) => finding.code === 'CRONCAGE_IMPOSSIBLE_DATE' && finding.severity === 'high'), true);
  }
});

test('February 29 in a non-leap horizon is unreachable rather than structurally impossible', () => {
  const report = auditCron('0 0 29 2 *', { horizonYears: 1, from: '2027-01-01T00:00:00Z' });
  assert.equal(report.findings.some((finding) => finding.code === 'CRONCAGE_UNREACHABLE_IN_HORIZON'), true);
});

test('February 29 in a leap horizon remains reachable', () => {
  const report = auditCron('0 0 29 2 *', { horizonYears: 2, from: '2027-01-01T00:00:00Z' });
  assert.equal(report.findings.some((finding) => finding.code === 'CRONCAGE_UNREACHABLE_IN_HORIZON'), false);
  assert.equal(report.nextRun, '2028-02-29T00:00:00.000Z');
});

test('impossible dates can be explicitly downgraded to advisory', () => {
  const report = auditCron('0 0 31 2 *', { allowImpossibleDates: true, from: '2027-01-01T00:00:00Z' });
  const finding = report.findings.find((item) => item.code === 'CRONCAGE_IMPOSSIBLE_DATE');
  assert.equal(finding.severity, 'low');
  assert.equal(report.safe, true);
});

test('validateCron returns normalized input for a safe schedule', () => {
  assert.equal(validateCron('0 0 * * 7', { from: '2027-01-01T00:00:00Z' }), '0 0 * * 0');
});

test('validateCron throws typed error for runaway schedules', () => {
  assertCronError('CRONCAGE_FREQUENCY_TOO_HIGH', () => validateCron('* * * * *', { from: '2027-01-01T00:00:00Z' }));
});

test('isSafeCron is false for invalid syntax', () => {
  assert.equal(isSafeCron('not cron'), false);
});

test('CronCageError exposes stable typed properties', () => {
  try {
    parseCron('60 * * * *');
    assert.fail('expected parse failure');
  } catch (error) {
    assert.equal(error instanceof CronCageError, true);
    assert.equal(error.code, 'CRONCAGE_VALUE_OUT_OF_RANGE');
    assert.equal(error.field, 'minute');
    assert.equal(typeof error.offset, 'number');
    assert.equal(typeof error.reason, 'string');
    assert.equal(error.toJSON().code, error.code);
  }
});

test('public error codes use the CRONCAGE prefix', () => {
  for (const value of Object.values(CODE)) assert.equal(value.startsWith('CRONCAGE_'), true);
});

test('severity constants are stable', () => {
  assert.deepEqual({ ...CRONCAGE_SEVERITY }, {
    CRITICAL: 'critical',
    HIGH: 'high',
    MEDIUM: 'medium',
    LOW: 'low',
    INFO: 'info'
  });
});

test('jitter is deterministic for the same seed', () => {
  const first = suggestJitteredCron('0 0 * * *', 'tenant-a');
  const second = suggestJitteredCron('0 0 * * *', 'tenant-a');
  assert.equal(first, second);
});

test('jitter moves minute zero away from zero', () => {
  for (const seed of ['a', 'b', 'tenant-1', 'tenant-2', 'job-99']) {
    const jittered = suggestJitteredCron('0 0 * * *', seed);
    assert.notEqual(jittered.split(' ')[0], '0');
    assert.equal(validateCron(jittered, { from: '2027-01-01T00:00:00Z' }), jittered);
  }
});

test('jitter leaves non-zero fixed minute schedules unchanged', () => {
  assert.equal(suggestJitteredCron('30 0 * * *', 'tenant'), '30 0 * * *');
});

test('jitter leaves list minute schedules unchanged', () => {
  assert.equal(suggestJitteredCron('0,30 * * * *', 'tenant'), '0,30 * * * *');
});

test('jitter supports six-field fixed schedules', () => {
  const jittered = suggestJitteredCron('0 0 0 * * *', 'tenant', 'highFreq');
  assert.equal(parseCron(jittered, 'highFreq').hasSeconds, true);
  assert.notEqual(jittered.split(' ')[1], '0');
});

test('invalid jitter seed type is rejected', () => {
  assertCronError('CRONCAGE_INVALID_INPUT', () => suggestJitteredCron('0 0 * * *', {}));
});

test('oversized jitter seed is rejected', () => {
  assertCronError('CRONCAGE_INVALID_INPUT', () => suggestJitteredCron('0 0 * * *', 'x'.repeat(129)));
});

test('DST transition advisory is emitted for a hazard hour', () => {
  const report = auditCron('30 2 * * *', { timezone: 'America/New_York', from: '2027-01-01T00:00:00Z' });
  assert.equal(report.findings.some((finding) => finding.code === 'CRONCAGE_DST_TRANSITION'), true);
});

test('DST advisory is not emitted for UTC', () => {
  const report = auditCron('30 2 * * *', { timezone: 'UTC', from: '2027-01-01T00:00:00Z' });
  assert.equal(report.findings.some((finding) => finding.code === 'CRONCAGE_DST_TRANSITION'), false);
});

test('DST advisory is not emitted for a zone without transitions', () => {
  const report = auditCron('30 2 * * *', { timezone: 'Africa/Abidjan', from: '2027-01-01T00:00:00Z' });
  assert.equal(report.findings.some((finding) => finding.code === 'CRONCAGE_DST_TRANSITION'), false);
});

test('terminal neutralization removes escape and bidi control effects', () => {
  const output = neutralizeTerminal('ok\u001B[31m\u202E\n\u2028end');
  assert.equal(output.includes('\u001B'), false);
  assert.equal(output.includes('\u202E'), false);
  assert.equal(output.includes('\n'), false);
  assert.equal(output.includes('\u2028'), false);
});

test('DST advisory detects a midnight transition zone', () => {
  const report = auditCron('0 0 * * *', { timezone: 'America/Santiago', from: '2027-01-01T00:00:00Z' });
  assert.equal(report.findings.some((finding) => finding.code === 'CRONCAGE_DST_TRANSITION'), true);
});

test('DST advisory is not emitted for hours outside transition windows', () => {
  const report = auditCron('30 4 * * *', { timezone: 'America/New_York', from: '2027-01-01T00:00:00Z' });
  assert.equal(report.findings.some((finding) => finding.code === 'CRONCAGE_DST_TRANSITION'), false);
});
