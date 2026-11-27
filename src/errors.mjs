/* Typed errors and stable public codes for croncage. */

export const CRONCAGE_ERROR_CODES = Object.freeze({
  INVALID_INPUT: 'CRONCAGE_INVALID_INPUT',
  INVALID_OPTIONS: 'CRONCAGE_INVALID_OPTIONS',
  POLICY_INVALID: 'CRONCAGE_POLICY_INVALID',
  RESOURCE_LIMIT: 'CRONCAGE_RESOURCE_LIMIT',
  INPUT_TOO_LONG: 'CRONCAGE_INPUT_TOO_LONG',
  FIELD_TOO_LONG: 'CRONCAGE_FIELD_TOO_LONG',
  CONTROL_CHARACTER: 'CRONCAGE_CONTROL_CHARACTER',
  BIDI_CONTROL: 'CRONCAGE_BIDI_CONTROL',
  UNICODE_WHITESPACE: 'CRONCAGE_UNICODE_WHITESPACE',
  UNPAIRED_SURROGATE: 'CRONCAGE_UNPAIRED_SURROGATE',
  WHITESPACE: 'CRONCAGE_WHITESPACE',
  INJECTION_CHARACTER: 'CRONCAGE_INJECTION_CHARACTER',
  CRONTAB_COMMAND: 'CRONCAGE_CRONTAB_COMMAND',
  ENVIRONMENT_ASSIGNMENT: 'CRONCAGE_ENVIRONMENT_ASSIGNMENT',
  FIELD_COUNT: 'CRONCAGE_FIELD_COUNT',
  SECONDS_FIELD_DISABLED: 'CRONCAGE_SECONDS_FIELD_DISABLED',
  UNKNOWN_MACRO: 'CRONCAGE_UNKNOWN_MACRO',
  REBOOT_DISABLED: 'CRONCAGE_REBOOT_DISABLED',
  REBOOT_NOT_SCHEDULABLE: 'CRONCAGE_REBOOT_NOT_SCHEDULABLE',
  EMPTY_FIELD: 'CRONCAGE_EMPTY_FIELD',
  LIST_EMPTY_ITEM: 'CRONCAGE_LIST_EMPTY_ITEM',
  TOO_MANY_LIST_ITEMS: 'CRONCAGE_TOO_MANY_LIST_ITEMS',
  DUPLICATE_LIST_ITEM: 'CRONCAGE_DUPLICATE_LIST_ITEM',
  INVALID_NUMBER: 'CRONCAGE_INVALID_NUMBER',
  VALUE_OUT_OF_RANGE: 'CRONCAGE_VALUE_OUT_OF_RANGE',
  INVALID_RANGE: 'CRONCAGE_INVALID_RANGE',
  REVERSE_RANGE: 'CRONCAGE_REVERSE_RANGE',
  INVALID_STEP: 'CRONCAGE_INVALID_STEP',
  STEP_OUT_OF_RANGE: 'CRONCAGE_STEP_OUT_OF_RANGE',
  QUARTZ_MODIFIER_DISABLED: 'CRONCAGE_QUARTZ_MODIFIER_DISABLED',
  QUARTZ_MODIFIER_INVALID: 'CRONCAGE_QUARTZ_MODIFIER_INVALID',
  INVALID_TIMEZONE: 'CRONCAGE_INVALID_TIMEZONE',
  INVALID_DATE: 'CRONCAGE_INVALID_DATE',
  COUNT_OUT_OF_RANGE: 'CRONCAGE_COUNT_OUT_OF_RANGE',
  IMPOSSIBLE_DATE: 'CRONCAGE_IMPOSSIBLE_DATE',
  UNREACHABLE_IN_HORIZON: 'CRONCAGE_UNREACHABLE_IN_HORIZON',
  FREQUENCY_TOO_HIGH: 'CRONCAGE_FREQUENCY_TOO_HIGH',
  TOO_MANY_RUNS_PER_HOUR: 'CRONCAGE_TOO_MANY_RUNS_PER_HOUR',
  TOO_MANY_RUNS_PER_DAY: 'CRONCAGE_TOO_MANY_RUNS_PER_DAY',
  BURST_PATTERN: 'CRONCAGE_BURST_PATTERN',
  THUNDERING_HERD: 'CRONCAGE_THUNDERING_HERD',
  DOM_DOW_UNION: 'CRONCAGE_DOM_DOW_UNION',
  DST_TRANSITION: 'CRONCAGE_DST_TRANSITION',
  REBOOT_ENABLED: 'CRONCAGE_REBOOT_ENABLED',
  QUARTZ_ENABLED: 'CRONCAGE_QUARTZ_ENABLED',
  FINDINGS_CAP: 'CRONCAGE_FINDINGS_CAP',
  POLICY_DENIED: 'CRONCAGE_POLICY_DENIED'
});

export const CODE = CRONCAGE_ERROR_CODES;

export const CRONCAGE_SEVERITY = Object.freeze({
  CRITICAL: 'critical',
  HIGH: 'high',
  MEDIUM: 'medium',
  LOW: 'low',
  INFO: 'info'
});

const DETAIL_KEYS = Object.freeze([
  'detail',
  'field',
  'offset',
  'limit',
  'actual',
  'expected',
  'value'
]);

function copyDetailValue(value, depth) {
  if (depth > 6 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    const output = [];
    for (const item of value) output.push(copyDetailValue(item, depth + 1));
    return output;
  }
  const output = {};
  for (const key of Object.keys(value)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    output[key] = copyDetailValue(value[key], depth + 1);
  }
  return output;
}

export class CronCageError extends Error {
  constructor(code, message, details) {
    super(String(message));
    this.name = 'CronCageError';
    this.code = code;
    this.reason = String(message);
    if (details && typeof details === 'object') {
      for (const key of DETAIL_KEYS) {
        if (Object.prototype.hasOwnProperty.call(details, key)) {
          this[key] = copyDetailValue(details[key], 0);
        }
      }
    }
  }

  toJSON() {
    const output = {
      name: this.name,
      code: this.code,
      message: this.reason
    };
    for (const key of DETAIL_KEYS) {
      if (Object.prototype.hasOwnProperty.call(this, key)) output[key] = this[key];
    }
    return output;
  }
}

export function throwCronCage(code, message, details) {
  throw new CronCageError(code, message, details);
}
