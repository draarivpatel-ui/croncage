import { CODE, CronCageError, CRONCAGE_SEVERITY, throwCronCage } from './errors.mjs';
import { suggestJitteredCron } from './jitter.mjs';
import { parseCron } from './parser.mjs';
import { policyPublicShape, resolvePolicy } from './policy.mjs';
import { coerceFromDate, dstHazardApplies, estimateFrequencyForAudit, nextRuns } from './schedule.mjs';
import { canonicalTimeZone, deepFreeze, isObjectLike, makeFinding, pushFinding, summarizeFindings } from './utils.mjs';

export const CRONCAGE_VERSION = '1.0.0';

function invalidOptions(message, field) {
  throwCronCage(CODE.INVALID_OPTIONS, message, { field });
}

function splitRuntimeOptions(options) {
  if (options === undefined) return { policyOptions: undefined, from: undefined };
  if (typeof options === 'string') return { policyOptions: options, from: undefined };
  if (!isObjectLike(options) || Array.isArray(options)) invalidOptions('options must be an object or policy preset name');
  if (!Object.prototype.hasOwnProperty.call(options, 'from') && 'from' in options) {
    invalidOptions('options must use an own from property', 'from');
  }
  const policyOptions = {};
  let from;
  for (const key of Object.keys(options)) {
    if (key === 'from') from = options[key];
    else policyOptions[key] = options[key];
  }
  return { policyOptions, from };
}

function reportForParseFailure(expression, policy, findings, error) {
  pushFinding(findings, makeFinding(
    error instanceof CronCageError ? error.code : CODE.INVALID_INPUT,
    'critical',
    error instanceof CronCageError ? error.reason : 'cron expression could not be parsed',
    { field: error instanceof CronCageError ? error.field : undefined, offset: error instanceof CronCageError ? error.offset : undefined }
  ), policy.maxFindings, { capped: false });
  const summary = summarizeFindings(findings);
  return deepFreeze({
    tool: 'croncage',
    version: CRONCAGE_VERSION,
    valid: false,
    safe: false,
    verdict: 'fail',
    expression: null,
    inputLength: typeof expression === 'string' ? expression.length : null,
    findings,
    summary,
    frequency: null,
    nextRun: null,
    policy: policyPublicShape(policy)
  });
}

function addPolicyAndScheduleFindings(expression, parsed, policy, fromMs, findings, state) {
  const severity = CRONCAGE_SEVERITY;
  if (parsed.type === 'reboot') {
    pushFinding(findings, makeFinding(
      CODE.REBOOT_ENABLED,
      'low',
      '@reboot is explicitly enabled but cannot be rate limited as a calendar schedule',
      { detail: { schedulable: false } }
    ), policy.maxFindings, state);
    return {
      frequency: estimateFrequencyForAudit(expression, policy),
      nextRun: null,
      firstRuns: []
    };
  }

  const frequency = estimateFrequencyForAudit(expression, policy, fromMs);
  let firstRuns = [];
  try {
    firstRuns = nextRuns(expression, 1, fromMs, policy);
  } catch (error) {
    if (!(error instanceof CronCageError)) throw error;
    pushFinding(findings, makeFinding(error.code, 'high', error.reason), policy.maxFindings, state);
  }

  if (!frequency.possible) {
    pushFinding(findings, makeFinding(
      CODE.IMPOSSIBLE_DATE,
      policy.allowImpossibleDates ? 'low' : 'high',
      'cron calendar constraints can never produce a fire date in the Gregorian calendar',
      { detail: { expression: parsed.normalized } }
    ), policy.maxFindings, state);
  } else if (firstRuns.length === 0) {
    pushFinding(findings, makeFinding(
      CODE.UNREACHABLE_IN_HORIZON,
      policy.allowImpossibleDates ? 'low' : 'high',
      'cron expression produces no fire time inside the configured horizon',
      { detail: { horizonYears: policy.horizonYears } }
    ), policy.maxFindings, state);
  }

  if (frequency.possible && frequency.minIntervalSeconds !== null) {
    if (frequency.minIntervalSeconds < policy.minIntervalSeconds) {
      pushFinding(findings, makeFinding(
        CODE.FREQUENCY_TOO_HIGH,
        'high',
        'minimum interval between consecutive fires is below the policy floor',
        { detail: { actualSeconds: frequency.minIntervalSeconds, minimumSeconds: policy.minIntervalSeconds } }
      ), policy.maxFindings, state);
    }
    if (frequency.maxRunsPerHour > policy.maxRunsPerHour) {
      pushFinding(findings, makeFinding(
        CODE.TOO_MANY_RUNS_PER_HOUR,
        'high',
        'maximum runs in a rolling hour exceed the policy cap',
        { detail: { actual: frequency.maxRunsPerHour, maximum: policy.maxRunsPerHour } }
      ), policy.maxFindings, state);
    }
    if (frequency.maxRunsPerDay > policy.maxRunsPerDay) {
      pushFinding(findings, makeFinding(
        CODE.TOO_MANY_RUNS_PER_DAY,
        'high',
        'maximum runs per day exceed the policy cap',
        { detail: { actual: frequency.maxRunsPerDay, maximum: policy.maxRunsPerDay } }
      ), policy.maxFindings, state);
    }
    if (frequency.minIntervalSeconds < 60 && policy.minIntervalSeconds >= 60) {
      pushFinding(findings, makeFinding(
        CODE.BURST_PATTERN,
        'medium',
        'schedule contains sub-minute burst behavior that is unsuitable for ordinary multi-tenant cron',
        { detail: { minIntervalSeconds: frequency.minIntervalSeconds } }
      ), policy.maxFindings, state);
    }
    const minuteValues = parsed.fields.minute.values;
    const secondValues = parsed.hasSeconds ? parsed.fields.second.values : [0];
    if (policy.thunderingHerdAdvisory && minuteValues.indexOf(0) !== -1 && secondValues.length === 1 && secondValues[0] === 0) {
      const midnight = parsed.fields.hour.values.length === 1 && parsed.fields.hour.values[0] === 0;
      pushFinding(findings, makeFinding(
        CODE.THUNDERING_HERD,
        'low',
        midnight ? 'midnight-aligned schedule can contribute to a thundering herd' : 'top-of-hour-aligned schedule can contribute to a thundering herd',
        { detail: { alignment: midnight ? 'midnight' : 'top-of-hour', jittered: suggestJitteredCron(expression, 'croncage', policy) } }
      ), policy.maxFindings, state);
    }
  }

  if (parsed.domDowBothRestricted) {
    pushFinding(findings, makeFinding(
      CODE.DOM_DOW_UNION,
      'medium',
      'restricted day-of-month and day-of-week fields use Vixie union semantics, which broadens the schedule',
      { detail: { semantics: 'union' } }
    ), policy.maxFindings, state);
  }
  if (parsed.quartz.used) {
    pushFinding(findings, makeFinding(
      CODE.QUARTZ_ENABLED,
      'info',
      'Quartz cron modifiers are in use and were explicitly enabled by policy',
      { detail: { modifiers: parsed.quartz.modifiers } }
    ), policy.maxFindings, state);
  }
  const timeZone = canonicalTimeZone(policy.timezone) || 'UTC';
  if (frequency.possible && dstHazardApplies(parsed, timeZone, fromMs, policy.horizonYears)) {
    pushFinding(findings, makeFinding(
      CODE.DST_TRANSITION,
      'low',
      'schedule fires inside a DST transition window in the configured IANA time zone',
      { detail: { timezone: timeZone } }
    ), policy.maxFindings, state);
  }

  return { frequency, nextRun: firstRuns.length > 0 ? firstRuns[0] : null, firstRuns };
}

export function auditCron(expression, options) {
  const runtime = splitRuntimeOptions(options);
  const policy = resolvePolicy(runtime.policyOptions);
  const findings = [];
  const state = { capped: false };
  let parsed;
  try {
    parsed = parseCron(expression, policy);
  } catch (error) {
    if (!(error instanceof CronCageError)) throw error;
    return reportForParseFailure(expression, policy, findings, error);
  }

  const fromMs = coerceFromDate(runtime.from);
  const schedule = addPolicyAndScheduleFindings(expression, parsed, policy, fromMs, findings, state);
  const summary = summarizeFindings(findings);
  const safe = summary.critical === 0 && summary.high === 0;
  return deepFreeze({
    tool: 'croncage',
    version: CRONCAGE_VERSION,
    valid: true,
    safe,
    verdict: safe ? (findings.length === 0 ? 'pass' : 'warn') : 'fail',
    expression: parsed.normalized,
    inputLength: typeof expression === 'string' ? expression.length : null,
    dialect: parsed.dialect,
    hasSeconds: parsed.hasSeconds,
    macro: parsed.macro,
    findings,
    summary,
    frequency: schedule.frequency,
    nextRun: schedule.nextRun,
    policy: policyPublicShape(policy)
  });
}

export function isSafeCron(expression, options) {
  return auditCron(expression, options).safe;
}

export function validateCron(expression, options) {
  const runtime = splitRuntimeOptions(options);
  const policy = resolvePolicy(runtime.policyOptions);
  const parsed = parseCron(expression, policy);
  const report = auditCron(expression, options);
  if (!report.safe) {
    const blocking = report.findings.find((finding) => finding.severity === 'critical' || finding.severity === 'high') || report.findings[0];
    throw new CronCageError(
      blocking ? blocking.code : CODE.POLICY_DENIED,
      blocking ? blocking.message : 'cron expression is denied by policy',
      { detail: { normalized: parsed.normalized } }
    );
  }
  return parsed.normalized;
}
