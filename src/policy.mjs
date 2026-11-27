import { CODE, throwCronCage } from './errors.mjs';
import { booleanOption, copyOwnOptions, deepFreeze, integerOption, isValidTimeZone } from './utils.mjs';

function basePolicy(name, values) {
  return deepFreeze({
    name,
    allowSeconds: false,
    allowMacros: true,
    allowReboot: false,
    allowQuartz: false,
    allowWraparoundRanges: false,
    allowImpossibleDates: false,
    minIntervalSeconds: 300,
    maxRunsPerHour: 12,
    maxRunsPerDay: 288,
    horizonYears: 8,
    maxExpressionLength: 256,
    maxFieldLength: 160,
    maxListItems: 80,
    maxNextRuns: 1000,
    maxFindings: 100,
    timezone: 'UTC',
    thunderingHerdAdvisory: true,
    ...values
  });
}

export const CRONCAGE_POLICIES = deepFreeze({
  strict: basePolicy('strict', {}),
  saas: basePolicy('saas', {
    minIntervalSeconds: 900,
    maxRunsPerHour: 4,
    maxRunsPerDay: 96
  }),
  ci: basePolicy('ci', {
    minIntervalSeconds: 3600,
    maxRunsPerHour: 1,
    maxRunsPerDay: 24
  }),
  highFreq: basePolicy('highFreq', {
    allowSeconds: true,
    minIntervalSeconds: 10,
    maxRunsPerHour: 360,
    maxRunsPerDay: 8640
  })
});

const POLICY_KEYS = Object.freeze([
  'policy',
  'name',
  'allowSeconds',
  'allowMacros',
  'allowReboot',
  'allowQuartz',
  'allowWraparoundRanges',
  'allowImpossibleDates',
  'minIntervalSeconds',
  'maxRunsPerHour',
  'maxRunsPerDay',
  'horizonYears',
  'maxExpressionLength',
  'maxFieldLength',
  'maxListItems',
  'maxNextRuns',
  'maxFindings',
  'timezone',
  'thunderingHerdAdvisory'
]);

function invalidPolicy(message, field) {
  throwCronCage(CODE.POLICY_INVALID, message, { field, detail: { option: field } });
}

export function getPolicy(name) {
  if (typeof name !== 'string') {
    throwCronCage(CODE.INVALID_INPUT, 'policy name must be a string');
  }
  const policy = CRONCAGE_POLICIES[name];
  if (!policy) {
    throwCronCage(CODE.INVALID_OPTIONS, 'unknown croncage policy preset', { value: name });
  }
  return policy;
}

function validatePolicy(policy) {
  for (const key of [
    'allowSeconds',
    'allowMacros',
    'allowReboot',
    'allowQuartz',
    'allowWraparoundRanges',
    'allowImpossibleDates',
    'thunderingHerdAdvisory'
  ]) {
    if (typeof policy[key] !== 'boolean') invalidPolicy(key + ' must be a boolean', key);
  }
  const integerRules = [
    ['minIntervalSeconds', 0, 86400],
    ['maxRunsPerHour', 1, 3600],
    ['maxRunsPerDay', 1, 86400],
    ['horizonYears', 1, 20],
    ['maxExpressionLength', 8, 4096],
    ['maxFieldLength', 8, 1024],
    ['maxListItems', 2, 256],
    ['maxNextRuns', 1, 10000],
    ['maxFindings', 0, 1000]
  ];
  for (const [key, min, max] of integerRules) {
    if (typeof policy[key] !== 'number' || !Number.isSafeInteger(policy[key]) || policy[key] < min || policy[key] > max) {
      invalidPolicy(key + ' must be a safe integer between ' + min + ' and ' + max, key);
    }
  }
  if (typeof policy.timezone !== 'string' || !isValidTimeZone(policy.timezone)) {
    invalidPolicy('timezone must be a valid IANA time zone name', 'timezone');
  }
  if (typeof policy.name !== 'string' || policy.name.length === 0 || policy.name.length > 32) {
    invalidPolicy('policy name must be a short string', 'name');
  }
}

export function createCronPolicy(overrides, base) {
  if (overrides !== undefined && (overrides === null || typeof overrides !== 'object' || Array.isArray(overrides))) {
    invalidPolicy('policy overrides must be an object', 'policy');
  }
  const baseObject = base === undefined
    ? CRONCAGE_POLICIES.strict
    : (typeof base === 'string' ? getPolicy(base) : base);
  if (baseObject === null || typeof baseObject !== 'object' || Array.isArray(baseObject)) {
    invalidPolicy('base policy must be a preset name or policy object', 'policy');
  }
  const source = {};
  for (const key of POLICY_KEYS) {
    if (key !== 'policy' && Object.prototype.hasOwnProperty.call(baseObject, key)) source[key] = baseObject[key];
  }
  if (overrides) {
    for (const key of Object.keys(overrides)) {
      if (!POLICY_KEYS.includes(key) || key === 'policy') invalidPolicy('unknown policy key ' + key, key);
      source[key] = overrides[key];
    }
    for (const key of POLICY_KEYS) {
      if (!Object.prototype.hasOwnProperty.call(overrides, key) && key in overrides) {
        invalidPolicy('policy overrides must use own properties rather than inherited properties', key);
      }
    }
  }
  validatePolicy(source);
  return deepFreeze(source);
}

export function resolvePolicy(options) {
  if (typeof options === 'string') return getPolicy(options);
  const copy = copyOwnOptions(options, POLICY_KEYS, 'options', invalidPolicy);
  let base = CRONCAGE_POLICIES.strict;
  if (copy.policy !== undefined) {
    if (typeof copy.policy === 'string') base = getPolicy(copy.policy);
    else if (copy.policy && typeof copy.policy === 'object' && !Array.isArray(copy.policy)) base = copy.policy;
    else invalidPolicy('policy must be a preset name or policy object', 'policy');
  }
  delete copy.policy;
  return createCronPolicy(copy, base);
}

export function policyPublicShape(policy) {
  return deepFreeze({
    name: policy.name,
    allowSeconds: policy.allowSeconds,
    allowMacros: policy.allowMacros,
    allowReboot: policy.allowReboot,
    allowQuartz: policy.allowQuartz,
    allowWraparoundRanges: policy.allowWraparoundRanges,
    allowImpossibleDates: policy.allowImpossibleDates,
    minIntervalSeconds: policy.minIntervalSeconds,
    maxRunsPerHour: policy.maxRunsPerHour,
    maxRunsPerDay: policy.maxRunsPerDay,
    horizonYears: policy.horizonYears,
    maxExpressionLength: policy.maxExpressionLength,
    maxFieldLength: policy.maxFieldLength,
    maxListItems: policy.maxListItems,
    maxNextRuns: policy.maxNextRuns,
    maxFindings: policy.maxFindings,
    timezone: policy.timezone,
    thunderingHerdAdvisory: policy.thunderingHerdAdvisory
  });
}
