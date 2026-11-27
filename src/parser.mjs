import { CODE, throwCronCage } from './errors.mjs';
import { resolvePolicy } from './policy.mjs';
import { deepFreeze, utf8ByteLength } from './utils.mjs';

const MONTH_NAMES = Object.freeze({
  JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6,
  JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12
});

const DOW_NAMES = Object.freeze({
  SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6
});

const FIELD_SPECS = Object.freeze({
  second: Object.freeze({ name: 'second', min: 0, max: 59, names: null }),
  minute: Object.freeze({ name: 'minute', min: 0, max: 59, names: null }),
  hour: Object.freeze({ name: 'hour', min: 0, max: 23, names: null }),
  dayOfMonth: Object.freeze({ name: 'dayOfMonth', min: 1, max: 31, names: null }),
  month: Object.freeze({ name: 'month', min: 1, max: 12, names: MONTH_NAMES }),
  dayOfWeek: Object.freeze({ name: 'dayOfWeek', min: 0, max: 6, names: DOW_NAMES })
});

const MACRO_FIELDS = Object.freeze({
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
  '@monthly': '0 0 1 * *',
  '@weekly': '0 0 * * 0',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@hourly': '0 * * * *'
});

function parseError(code, message, field, offset, detail) {
  throwCronCage(code, message, { field, offset, detail });
}

function isDigit(code) {
  return code >= 48 && code <= 57;
}

function isDigitsOnly(text) {
  if (text.length === 0) return false;
  for (let index = 0; index < text.length; index += 1) {
    if (!isDigit(text.charCodeAt(index))) return false;
  }
  return true;
}

function isUnicodeWhitespace(code) {
  return code === 0x00A0 || code === 0x1680 || (code >= 0x2000 && code <= 0x200A) ||
    code === 0x2028 || code === 0x2029 || code === 0x202F || code === 0x205F ||
    code === 0x3000 || code === 0xFEFF;
}

function isBidiControl(code) {
  return (code >= 0x200E && code <= 0x200F) || (code >= 0x202A && code <= 0x202E) ||
    (code >= 0x2066 && code <= 0x2069);
}

function scanInput(input, policy) {
  if (typeof input !== 'string') {
    parseError(CODE.INVALID_INPUT, 'cron expression must be a string', undefined, undefined, { actualType: typeof input });
  }
  if (input.length === 0) parseError(CODE.INVALID_INPUT, 'cron expression must not be empty');
  const inputBytes = utf8ByteLength(input);
  if (inputBytes > policy.maxExpressionLength) {
    parseError(CODE.INPUT_TOO_LONG, 'cron expression UTF-8 byte length exceeds the policy cap', undefined, undefined, {
      length: inputBytes,
      maximum: policy.maxExpressionLength
    });
  }

  for (let index = 0; index < input.length; index += 1) {
    const code = input.charCodeAt(index);
    if (code >= 0xD800 && code <= 0xDBFF) {
      const next = input.charCodeAt(index + 1);
      if (next >= 0xDC00 && next <= 0xDFFF) {
        parseError(CODE.INVALID_INPUT, 'cron expression must use ASCII syntax', undefined, index);
      }
      parseError(CODE.UNPAIRED_SURROGATE, 'cron expression contains an unpaired surrogate', undefined, index);
    }
    if (code >= 0xDC00 && code <= 0xDFFF) parseError(CODE.UNPAIRED_SURROGATE, 'cron expression contains an unpaired surrogate', undefined, index);
    if (code === 10 || code === 13) parseError(CODE.INJECTION_CHARACTER, 'cron expression contains a newline or carriage return', undefined, index);
    if (isUnicodeWhitespace(code)) parseError(CODE.UNICODE_WHITESPACE, 'cron expression contains Unicode whitespace', undefined, index);
    if (isBidiControl(code)) parseError(CODE.BIDI_CONTROL, 'cron expression contains a bidirectional control character', undefined, index);
    if ((code < 32 && code !== 9) || (code >= 127 && code <= 159)) {
      parseError(CODE.CONTROL_CHARACTER, 'cron expression contains a control character', undefined, index);
    }
    if (code === 37 || code === 59 || code === 124 || code === 96 || code === 36 || code === 38 || code === 60 || code === 62 || code === 92) {
      parseError(CODE.INJECTION_CHARACTER, 'cron expression contains a crontab or shell injection character', undefined, index, { character: input[index] });
    }
    if (code === 61) parseError(CODE.ENVIRONMENT_ASSIGNMENT, 'cron expression contains a crontab environment assignment character', undefined, index);
    if (code > 126) parseError(CODE.INVALID_INPUT, 'cron expression must use ASCII syntax', undefined, index);
  }
  const first = input.charCodeAt(0);
  const last = input.charCodeAt(input.length - 1);
  if (first === 32 || first === 9 || last === 32 || last === 9) {
    parseError(CODE.WHITESPACE, 'cron expression must not have leading or trailing whitespace');
  }
}

function splitAsciiWhitespace(input) {
  const tokens = [];
  let start = -1;
  for (let index = 0; index < input.length; index += 1) {
    const code = input.charCodeAt(index);
    if (code === 32 || code === 9) {
      if (start !== -1) {
        tokens.push(input.slice(start, index));
        start = -1;
      }
    } else if (start === -1) {
      start = index;
    }
  }
  if (start !== -1) tokens.push(input.slice(start));
  return tokens;
}

function splitOnceAwareList(token, field) {
  const parts = [];
  let start = 0;
  for (let index = 0; index <= token.length; index += 1) {
    if (index === token.length || token[index] === ',') {
      const part = token.slice(start, index);
      if (part.length === 0) parseError(CODE.LIST_EMPTY_ITEM, 'cron list contains an empty item', field, index);
      parts.push(part);
      start = index + 1;
    }
  }
  return parts;
}

function unsignedInteger(text, field, offset) {
  if (!isDigitsOnly(text)) parseError(CODE.INVALID_NUMBER, 'expected a decimal unsigned integer', field, offset, { value: text });
  const value = Number(text);
  if (!Number.isSafeInteger(value)) parseError(CODE.INVALID_NUMBER, 'integer is too large', field, offset, { value: text });
  return value;
}

function dayOfWeekRawToValue(raw, quartzNumbering) {
  return quartzNumbering ? raw - 1 : (raw === 7 ? 0 : raw);
}

function dayOfWeekValueToRaw(value, quartzNumbering) {
  return quartzNumbering ? value + 1 : value;
}

function parseAtom(text, spec, offset, quartzNumbering) {
  if (isDigitsOnly(text)) {
    const raw = unsignedInteger(text, spec.name, offset);
    const quartzDayOfWeek = spec.name === 'dayOfWeek' && quartzNumbering === true;
    const minimumAccepted = quartzDayOfWeek ? 1 : spec.min;
    const maximumAccepted = spec.name === 'dayOfWeek' ? 7 : spec.max;
    if (raw < minimumAccepted || raw > maximumAccepted) {
      parseError(CODE.VALUE_OUT_OF_RANGE, spec.name + ' value is outside its valid range', spec.name, offset, {
        value: raw,
        minimum: minimumAccepted,
        maximum: maximumAccepted
      });
    }
    const value = spec.name === 'dayOfWeek' ? dayOfWeekRawToValue(raw, quartzDayOfWeek) : raw;
    const canonical = spec.name === 'dayOfWeek' ? String(dayOfWeekValueToRaw(value, quartzDayOfWeek)) : String(value);
    return { raw, value, canonical };
  }
  if (spec.names) {
    const upper = text.toUpperCase();
    if (Object.prototype.hasOwnProperty.call(spec.names, upper)) {
      const value = spec.names[upper];
      const quartzDayOfWeek = spec.name === 'dayOfWeek' && quartzNumbering === true;
      const raw = spec.name === 'dayOfWeek' ? dayOfWeekValueToRaw(value, quartzDayOfWeek) : value;
      return { raw, value, canonical: String(raw) };
    }
  }
  parseError(CODE.INVALID_NUMBER, 'invalid ' + spec.name + ' value', spec.name, offset, { value: text });
}

function rangeValues(startRaw, endRaw, spec, wrap, quartzNumbering) {
  const values = [];
  const mapValue = (raw) => (
    spec.name === 'dayOfWeek' ? dayOfWeekRawToValue(raw, quartzNumbering === true) : raw
  );
  if (!wrap) {
    for (let value = startRaw; value <= endRaw; value += 1) values.push(mapValue(value));
    return values;
  }
  const cycleMaximum = spec.name === 'dayOfWeek' ? 7 : spec.max;
  for (let value = startRaw; value <= cycleMaximum; value += 1) values.push(mapValue(value));
  const continuationStart = spec.name === 'dayOfWeek'
    ? (quartzNumbering === true ? 1 : spec.min + 1)
    : spec.min;
  for (let value = continuationStart; value <= endRaw; value += 1) values.push(mapValue(value));
  return values;
}

function applyStep(values, step) {
  if (step === null) return values;
  const output = [];
  for (let index = 0; index < values.length; index += step) output.push(values[index]);
  return output;
}

function containsQuartzMarker(item) {
  if (item.indexOf('?') !== -1 || item.indexOf('#') !== -1) return true;
  const upper = item.toUpperCase();
  return upper === 'L' || upper === 'LW' || upper.endsWith('W') || (upper.endsWith('L') && upper.length > 1);
}

function tokenHasQuartzMarker(token) {
  return token.split(',').some((item) => containsQuartzMarker(item));
}

function parseQuartzSpecial(item, spec, policy, offset, quartzNumbering) {
  if ((spec.name !== 'dayOfMonth' && spec.name !== 'dayOfWeek') || !containsQuartzMarker(item)) return null;
  if (!policy.allowQuartz) {
    parseError(CODE.QUARTZ_MODIFIER_DISABLED, 'Quartz cron modifiers are disabled by policy', spec.name, offset, { value: item });
  }
  const upper = item.toUpperCase();
  if (upper === '?') {
    return { kind: 'unspecified', values: [], any: true, unspecified: true, canonical: '?', quartz: 'question' };
  }
  if (spec.name === 'dayOfMonth') {
    if (upper === 'L') return { kind: 'lastDayOfMonth', values: [], any: false, unspecified: false, canonical: 'L', quartz: 'L' };
    if (upper === 'LW') return { kind: 'lastWeekdayOfMonth', values: [], any: false, unspecified: false, canonical: 'LW', quartz: 'LW' };
    if (upper.endsWith('W') && upper.length > 1) {
      const dayText = upper.slice(0, -1);
      if (isDigitsOnly(dayText)) {
        const day = unsignedInteger(dayText, spec.name, offset);
        if (day < 1 || day > 31) parseError(CODE.VALUE_OUT_OF_RANGE, 'nearest weekday day is outside 1 through 31', spec.name, offset, { value: day });
        return { kind: 'nearestWeekday', day, values: [], any: false, unspecified: false, canonical: String(day) + 'W', quartz: 'W' };
      }
    }
    parseError(CODE.QUARTZ_MODIFIER_INVALID, 'invalid Quartz day-of-month modifier', spec.name, offset, { value: item });
  }

  if (upper === 'L') {
    return { kind: 'values', values: [6], any: false, unspecified: false, canonical: '7', quartz: 'dowL' };
  }
  const hashIndex = upper.indexOf('#');
  if (hashIndex !== -1) {
    if (upper.indexOf('#', hashIndex + 1) !== -1) parseError(CODE.QUARTZ_MODIFIER_INVALID, 'duplicate nth-weekday marker', spec.name, offset, { value: item });
    const left = upper.slice(0, hashIndex);
    const right = upper.slice(hashIndex + 1);
    const atom = parseAtom(left, spec, offset, quartzNumbering);
    if (!isDigitsOnly(right)) parseError(CODE.QUARTZ_MODIFIER_INVALID, 'nth-weekday ordinal must be numeric', spec.name, offset, { value: item });
    const nth = unsignedInteger(right, spec.name, offset + hashIndex + 1);
    if (nth < 1 || nth > 5) parseError(CODE.VALUE_OUT_OF_RANGE, 'nth-weekday ordinal must be 1 through 5', spec.name, offset, { value: nth });
    return { kind: 'nthWeekdayOfMonth', weekday: atom.value, nth, values: [], any: false, unspecified: false, canonical: atom.canonical + '#' + nth, quartz: '#' };
  }
  if (upper.endsWith('L') && upper.length > 1) {
    const atom = parseAtom(upper.slice(0, -1), spec, offset, quartzNumbering);
    return { kind: 'lastWeekdayOfWeek', weekday: atom.value, values: [], any: false, unspecified: false, canonical: atom.canonical + 'L', quartz: 'weekdayL' };
  }
  parseError(CODE.QUARTZ_MODIFIER_INVALID, 'invalid Quartz day-of-week modifier', spec.name, offset, { value: item });
}

function parseNormalItem(item, spec, policy, offset, quartzNumbering) {
  let base = item;
  let step = null;
  let canonicalStep = '';
  const slashIndex = item.indexOf('/');
  if (slashIndex !== -1) {
    if (item.indexOf('/', slashIndex + 1) !== -1) parseError(CODE.INVALID_STEP, 'cron item contains more than one step separator', spec.name, offset, { value: item });
    base = item.slice(0, slashIndex);
    const stepText = item.slice(slashIndex + 1);
    step = unsignedInteger(stepText, spec.name, offset + slashIndex + 1);
    if (step === 0) parseError(CODE.INVALID_STEP, 'cron step must not be zero', spec.name, offset + slashIndex + 1);
    canonicalStep = '/' + String(step);
  }
  if (base.length === 0) parseError(CODE.EMPTY_FIELD, 'cron step has an empty range base', spec.name, offset, { value: item });

  let values;
  let canonicalBase;
  if (base === '*') {
    values = rangeValues(spec.min, spec.name === 'dayOfWeek' ? 7 : spec.max, spec, false);
    if (spec.name === 'dayOfWeek') values.pop();
    canonicalBase = '*';
    const width = spec.max - spec.min + 1;
    if (step !== null && step > width) parseError(CODE.STEP_OUT_OF_RANGE, 'cron step exceeds the field range', spec.name, offset, { step, maximum: width });
    canonicalBase += canonicalStep;
    values = applyStep(values, step);
  } else {
    const hyphenIndex = base.indexOf('-');
    if (hyphenIndex !== -1) {
      if (base.indexOf('-', hyphenIndex + 1) !== -1 || hyphenIndex === 0 || hyphenIndex === base.length - 1) {
        parseError(CODE.INVALID_RANGE, 'cron range must have exactly two endpoints', spec.name, offset, { value: item });
      }
      const left = parseAtom(base.slice(0, hyphenIndex), spec, offset, quartzNumbering);
      const right = parseAtom(base.slice(hyphenIndex + 1), spec, offset + hyphenIndex + 1, quartzNumbering);
      const wrap = left.raw > right.raw;
      if (wrap && !policy.allowWraparoundRanges) {
        parseError(CODE.REVERSE_RANGE, 'reverse or wraparound cron ranges are disabled by policy', spec.name, offset, {
          start: left.raw,
          end: right.raw
        });
      }
      const rawValues = rangeValues(left.raw, right.raw, spec, wrap, quartzNumbering);
      const width = rawValues.length;
      if (step !== null && step > width) parseError(CODE.STEP_OUT_OF_RANGE, 'cron step exceeds the selected range width', spec.name, offset, { step, maximum: width });
      values = applyStep(rawValues, step);
      const canonicalRight = spec.name === 'dayOfWeek' && right.raw === 7 ? '7' : right.canonical;
      canonicalBase = left.canonical + '-' + canonicalRight + canonicalStep;
    } else {
      if (step !== null) parseError(CODE.INVALID_STEP, 'a step requires a wildcard or range base', spec.name, offset, { value: item });
      const atom = parseAtom(base, spec, offset, quartzNumbering);
      values = [atom.value];
      canonicalBase = atom.canonical;
    }
  }
  return { values, canonical: canonicalBase };
}

function parseField(token, spec, policy, offset, quartzNumbering) {
  if (token.length === 0) parseError(CODE.EMPTY_FIELD, spec.name + ' field must not be empty', spec.name, offset);
  const tokenBytes = utf8ByteLength(token);
  if (tokenBytes > policy.maxFieldLength) {
    parseError(CODE.FIELD_TOO_LONG, spec.name + ' field UTF-8 byte length exceeds the policy cap', spec.name, offset, {
      length: tokenBytes,
      maximum: policy.maxFieldLength
    });
  }
  const items = splitOnceAwareList(token, spec.name);
  if (items.length > policy.maxListItems) {
    parseError(CODE.TOO_MANY_LIST_ITEMS, spec.name + ' list exceeds the policy item cap', spec.name, offset, {
      count: items.length,
      maximum: policy.maxListItems
    });
  }

  let special = null;
  if (items.length === 1) special = parseQuartzSpecial(items[0], spec, policy, offset, quartzNumbering);
  else {
    for (const item of items) {
      if (containsQuartzMarker(item) && (spec.name === 'dayOfMonth' || spec.name === 'dayOfWeek')) {
        if (!policy.allowQuartz) parseError(CODE.QUARTZ_MODIFIER_DISABLED, 'Quartz cron modifiers are disabled by policy', spec.name, offset, { value: item });
        parseError(CODE.QUARTZ_MODIFIER_INVALID, 'Quartz modifiers must occupy the whole field in this dialect subset', spec.name, offset, { value: item });
      }
    }
  }
  if (special) return special;

  const values = [];
  const seen = new Set();
  const canonicalEntries = [];
  for (const item of items) {
    const parsed = parseNormalItem(item, spec, policy, offset, quartzNumbering);
    canonicalEntries.push({ canonical: parsed.canonical, first: Math.min(...parsed.values) });
    for (const value of parsed.values) {
      if (seen.has(value)) {
        parseError(CODE.DUPLICATE_LIST_ITEM, spec.name + ' list contains duplicate or overlapping values', spec.name, offset, { value });
      }
      seen.add(value);
      values.push(value);
    }
  }
  values.sort((a, b) => a - b);
  canonicalEntries.sort((left, right) => left.first - right.first);
  const span = spec.max - spec.min + 1;
  const any = values.length === span;
  return {
    kind: any ? 'all' : 'values',
    values,
    any,
    unspecified: false,
    canonical: canonicalEntries.map((entry) => entry.canonical).join(','),
    quartz: null
  };
}

function parseFields(tokens, hasSeconds, policy, macro) {
  const names = hasSeconds
    ? ['second', 'minute', 'hour', 'dayOfMonth', 'month', 'dayOfWeek']
    : ['minute', 'hour', 'dayOfMonth', 'month', 'dayOfWeek'];
  const fields = {};
  const canonicalTokens = [];
  const quartzModifiers = [];
  const dayOfMonthIndex = hasSeconds ? 3 : 2;
  const dayOfWeekIndex = hasSeconds ? 5 : 4;
  const quartzNumbering = tokenHasQuartzMarker(tokens[dayOfMonthIndex]) || tokenHasQuartzMarker(tokens[dayOfWeekIndex]);
  let searchFrom = 0;
  for (let index = 0; index < names.length; index += 1) {
    const spec = FIELD_SPECS[names[index]];
    const token = tokens[index];
    const offset = macro ? 0 : searchFrom;
    const parsed = parseField(token, spec, policy, offset, spec.name === 'dayOfWeek' && quartzNumbering);
    fields[spec.name] = parsed;
    canonicalTokens.push(parsed.canonical);
    if (parsed.quartz !== null && parsed.quartz !== undefined && parsed.quartz !== 'question') quartzModifiers.push(parsed.quartz);
    if (!macro) searchFrom += token.length + 1;
  }
  if (!hasSeconds) fields.second = null;
  const dom = fields.dayOfMonth;
  const dow = fields.dayOfWeek;
  const domRestricted = !dom.any && !dom.unspecified;
  const dowRestricted = !dow.any && !dow.unspecified;
  const quartzUsed = quartzModifiers.length > 0 || dom.unspecified || dow.unspecified;
  if (quartzUsed && domRestricted && dowRestricted) {
    parseError(CODE.QUARTZ_MODIFIER_INVALID, 'Quartz dialect requires day-of-month or day-of-week to be unspecified when modifiers are used', 'dayOfWeek', undefined, { semantics: 'quartz' });
  }
  return {
    type: 'cron',
    normalized: canonicalTokens.join(' '),
    hasSeconds,
    macro,
    fields,
    dialect: quartzModifiers.length > 0 || dom.unspecified || dow.unspecified ? 'quartz' : 'vixie',
    quartz: {
      used: quartzModifiers.length > 0 || dom.unspecified || dow.unspecified,
      modifiers: quartzModifiers
    },
    domRestricted,
    dowRestricted,
    domDowBothRestricted: domRestricted && dowRestricted
  };
}

export function parseCron(input, options) {
  const policy = resolvePolicy(options);
  scanInput(input, policy);
  const tokens = splitAsciiWhitespace(input);
  if (input[0] === '@') {
    if (!policy.allowMacros) parseError(CODE.POLICY_DENIED, 'cron macros are disabled by policy');
    if (tokens.length !== 1) parseError(CODE.CRONTAB_COMMAND, 'a macro cron expression must not contain extra fields or commands', undefined, input.length);
    const macro = input.toLowerCase();
    if (macro === '@reboot') {
      if (!policy.allowReboot) parseError(CODE.REBOOT_DISABLED, '@reboot is disabled for multi-tenant schedulers by policy');
      return deepFreeze({
        type: 'reboot',
        normalized: '@reboot',
        hasSeconds: false,
        macro: '@reboot',
        fields: null,
        dialect: 'vixie',
        quartz: { used: false, modifiers: [] },
        domRestricted: false,
        dowRestricted: false,
        domDowBothRestricted: false
      });
    }
    if (!Object.prototype.hasOwnProperty.call(MACRO_FIELDS, macro)) {
      parseError(CODE.UNKNOWN_MACRO, 'unknown cron macro', undefined, 0, { value: input });
    }
    return deepFreeze(parseFields(MACRO_FIELDS[macro].split(' '), false, policy, macro));
  }

  if (tokens.length > 6) {
    parseError(CODE.CRONTAB_COMMAND, 'cron expression contains trailing crontab command text', undefined, undefined, { fields: tokens.length });
  }
  if (tokens.length === 6 && !policy.allowSeconds) {
    parseError(CODE.SECONDS_FIELD_DISABLED, 'six-field cron expressions with seconds are disabled by policy', 'second', 0, { fields: 6 });
  }
  if (tokens.length !== 5 && tokens.length !== 6) {
    if (tokens.length > 5) parseError(CODE.CRONTAB_COMMAND, 'cron expression contains trailing crontab command text', undefined, undefined, { fields: tokens.length });
    parseError(CODE.FIELD_COUNT, 'cron expression must contain exactly five fields, or six when seconds are enabled', undefined, undefined, { fields: tokens.length });
  }
  return deepFreeze(parseFields(tokens, tokens.length === 6, policy, null));
}

export function normalizeCron(input, options) {
  return parseCron(input, options).normalized;
}
