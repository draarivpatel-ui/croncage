import { CODE, throwCronCage } from './errors.mjs';
import { parseCron } from './parser.mjs';
import { resolvePolicy } from './policy.mjs';
import { canonicalTimeZone, deepFreeze } from './utils.mjs';

const DAY_MS = 86400000;
const PROFILE_CACHE_LIMIT = 512;
const FORMATTER_CACHE_LIMIT = 128;
const profileCache = new Map();
const formatterCache = new Map();

function daysInMonth(year, month) {
  if (month === 2) {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return leap ? 29 : 28;
  }
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

function utcDayOfWeek(year, month, day) {
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

function hasValue(field, value) {
  return field.values.indexOf(value) !== -1;
}

function nearestWeekdayInMonth(year, month, requestedDay) {
  const dimension = daysInMonth(year, month);
  if (requestedDay > dimension) return null;
  let day = requestedDay;
  const dow = utcDayOfWeek(year, month, day);
  if (dow === 6) {
    if (day === 1) day = 3;
    else day -= 1;
  } else if (dow === 0) {
    if (day === dimension) day -= 2;
    else day += 1;
  }
  return day;
}

function lastWeekdayInMonth(year, month) {
  for (let day = daysInMonth(year, month); day >= 1; day -= 1) {
    const dow = utcDayOfWeek(year, month, day);
    if (dow >= 1 && dow <= 5) return day;
  }
  return 1;
}

function domMatches(field, year, month, day) {
  if (field.unspecified || field.any) return true;
  const dimension = daysInMonth(year, month);
  if (field.kind === 'values') return hasValue(field, day);
  if (field.kind === 'lastDayOfMonth') return day === dimension;
  if (field.kind === 'nearestWeekday') {
    const nearest = nearestWeekdayInMonth(year, month, field.day);
    return nearest !== null && day === nearest;
  }
  if (field.kind === 'lastWeekdayOfMonth') return day === lastWeekdayInMonth(year, month);
  return false;
}

function dowMatches(field, year, month, day) {
  if (field.unspecified || field.any) return true;
  const dow = utcDayOfWeek(year, month, day);
  if (field.kind === 'values') return hasValue(field, dow);
  if (field.kind === 'lastWeekdayOfWeek') return dow === field.weekday && day + 7 > daysInMonth(year, month);
  if (field.kind === 'nthWeekdayOfMonth') return dow === field.weekday && Math.floor((day - 1) / 7) + 1 === field.nth;
  return false;
}

export function cronDateMatches(parsed, year, month, day) {
  if (!hasValue(parsed.fields.month, month)) return false;
  const dom = parsed.fields.dayOfMonth;
  const dow = parsed.fields.dayOfWeek;
  const domRestricted = !dom.any && !dom.unspecified;
  const dowRestricted = !dow.any && !dow.unspecified;
  if (domRestricted && dowRestricted) {
    return domMatches(dom, year, month, day) || dowMatches(dow, year, month, day);
  }
  if (domRestricted) return domMatches(dom, year, month, day);
  if (dowRestricted) return dowMatches(dow, year, month, day);
  return true;
}

function timeOfDayValues(parsed) {
  const seconds = parsed.hasSeconds ? parsed.fields.second.values : [0];
  const output = [];
  for (const hour of parsed.fields.hour.values) {
    for (const minute of parsed.fields.minute.values) {
      for (const second of seconds) output.push(hour * 3600 + minute * 60 + second);
    }
  }
  output.sort((a, b) => a - b);
  return output;
}

function cacheSetLimited(map, key, value, limit) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  if (map.size > limit) {
    const oldest = map.keys().next().value;
    map.delete(oldest);
  }
}

function activeDateProfile(parsed) {
  const key = parsed.normalized + '|' + (parsed.hasSeconds ? 's' : 'n');
  const cached = profileCache.get(key);
  if (cached) return cached;
  const dom = parsed.fields.dayOfMonth;
  const dow = parsed.fields.dayOfWeek;
  if (parsed.fields.month.any && (dom.any || dom.unspecified) && (dow.any || dow.unspecified)) {
    const dailyProfile = { possible: true, minGapDays: 1, activeDaysPer400Years: 146097 };
    cacheSetLimited(profileCache, key, dailyProfile, PROFILE_CACHE_LIMIT);
    return dailyProfile;
  }
  let serial = 0;
  let first = null;
  let last = null;
  let previous = null;
  let activeCount = 0;
  let minGapDays = Infinity;
  for (let year = 2000; year <= 2399; year += 1) {
    for (let month = 1; month <= 12; month += 1) {
      const dimension = daysInMonth(year, month);
      if (!hasValue(parsed.fields.month, month)) {
        serial += dimension;
        continue;
      }
      for (let day = 1; day <= dimension; day += 1) {
        if (cronDateMatches(parsed, year, month, day)) {
          if (first === null) first = serial;
          if (previous !== null) {
            const gap = serial - previous;
            if (gap < minGapDays) minGapDays = gap;
          }
          previous = serial;
          last = serial;
          activeCount += 1;
        }
        serial += 1;
      }
    }
  }
  const cycleDays = serial;
  if (activeCount > 1 && first !== null && last !== null) {
    const wrapGap = cycleDays - last + first;
    if (wrapGap < minGapDays) minGapDays = wrapGap;
  }
  if (!Number.isFinite(minGapDays)) minGapDays = activeCount === 0 ? null : cycleDays;
  const profile = {
    possible: activeCount > 0,
    minGapDays,
    activeDaysPer400Years: activeCount
  };
  cacheSetLimited(profileCache, key, profile, PROFILE_CACHE_LIMIT);
  return profile;
}

function minimumIntradayGap(times) {
  if (times.length < 2) return null;
  let minimum = Infinity;
  for (let index = 1; index < times.length; index += 1) {
    const gap = times[index] - times[index - 1];
    if (gap < minimum) minimum = gap;
  }
  return minimum;
}

function maximumRunsPerHour(times, consecutiveDaysPossible) {
  if (times.length === 0) return 0;
  const source = consecutiveDaysPossible ? times.concat(times.map((value) => value + 86400)) : times.slice();
  let right = 0;
  let maximum = 0;
  const leftLimit = times.length;
  for (let left = 0; left < leftLimit; left += 1) {
    if (right < left) right = left;
    const end = source[left] + 3600;
    while (right < source.length && source[right] < end) right += 1;
    const count = right - left;
    if (count > maximum) maximum = count;
  }
  return maximum;
}

export function estimateFrequency(expression, options) {
  const policy = resolvePolicy(options);
  const parsed = parseCron(expression, policy);
  if (parsed.type === 'reboot') {
    return deepFreeze({
      expression: parsed.normalized,
      hasSeconds: false,
      possible: false,
      reboot: true,
      timesPerDay: 0,
      minIntervalSeconds: null,
      maxRunsPerHour: 0,
      maxRunsPerDay: 0,
      activeDateMinGapDays: null,
      horizonYears: policy.horizonYears,
      timezone: canonicalTimeZone(policy.timezone) || 'UTC'
    });
  }
  const times = timeOfDayValues(parsed);
  const profile = activeDateProfile(parsed);
  if (!profile.possible) {
    return deepFreeze({
      expression: parsed.normalized,
      hasSeconds: parsed.hasSeconds,
      possible: false,
      reboot: false,
      timesPerDay: 0,
      minIntervalSeconds: null,
      maxRunsPerHour: 0,
      maxRunsPerDay: 0,
      activeDateMinGapDays: null,
      horizonYears: policy.horizonYears,
      timezone: canonicalTimeZone(policy.timezone) || 'UTC'
    });
  }
  const intraday = minimumIntradayGap(times);
  const first = times[0];
  const last = times[times.length - 1];
  const crossDay = 86400 - last + (profile.minGapDays - 1) * 86400 + first;
  const minIntervalSeconds = intraday === null ? crossDay : Math.min(intraday, crossDay);
  return deepFreeze({
    expression: parsed.normalized,
    hasSeconds: parsed.hasSeconds,
    possible: true,
    reboot: false,
    timesPerDay: times.length,
    minIntervalSeconds,
    maxRunsPerHour: maximumRunsPerHour(times, profile.minGapDays === 1),
    maxRunsPerDay: times.length,
    activeDateMinGapDays: profile.minGapDays,
    activeDaysPer400Years: profile.activeDaysPer400Years,
    horizonYears: policy.horizonYears,
    timezone: canonicalTimeZone(policy.timezone) || 'UTC'
  });
}

function formatterFor(timeZone) {
  const key = canonicalTimeZone(timeZone) || 'UTC';
  let formatter = formatterCache.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: key,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    });
    cacheSetLimited(formatterCache, key, formatter, FORMATTER_CACHE_LIMIT);
  }
  return formatter;
}

function partsInZone(timestamp, timeZone) {
  if (timeZone === 'UTC') {
    const date = new Date(timestamp);
    return {
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
      day: date.getUTCDate(),
      hour: date.getUTCHours(),
      minute: date.getUTCMinutes(),
      second: date.getUTCSeconds()
    };
  }
  const parts = formatterFor(timeZone).formatToParts(timestamp);
  const output = { year: 0, month: 0, day: 0, hour: 0, minute: 0, second: 0 };
  for (const part of parts) {
    if (part.type === 'year') output.year = Number(part.value);
    else if (part.type === 'month') output.month = Number(part.value);
    else if (part.type === 'day') output.day = Number(part.value);
    else if (part.type === 'hour') output.hour = Number(part.value) % 24;
    else if (part.type === 'minute') output.minute = Number(part.value);
    else if (part.type === 'second') output.second = Number(part.value);
  }
  return output;
}

function sameWallParts(parts, year, month, day, hour, minute, second) {
  return parts.year === year && parts.month === month && parts.day === day &&
    parts.hour === hour && parts.minute === minute && parts.second === second;
}

function offsetMinutesAt(timestamp, timeZone) {
  if (timeZone === 'UTC') return 0;
  const floored = Math.floor(timestamp / 1000) * 1000;
  const parts = partsInZone(floored, timeZone);
  const wallAsUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return Math.round((wallAsUtc - floored) / 60000);
}

function zonedWallToUtcCandidates(year, month, day, hour, minute, second, timeZone) {
  if (timeZone === 'UTC') return [Date.UTC(year, month - 1, day, hour, minute, second)];
  const wallAsUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  if (!Number.isFinite(wallAsUtc)) return [];
  const offsets = new Set();
  for (const deltaHours of [-36, -18, 0, 18, 36]) {
    const offset = offsetMinutesAt(wallAsUtc + deltaHours * 3600000, timeZone);
    if (Number.isFinite(offset)) offsets.add(offset);
  }
  const candidates = new Set();
  for (const offset of offsets) {
    const candidate = wallAsUtc - offset * 60000;
    if (Number.isFinite(candidate) && sameWallParts(partsInZone(candidate, timeZone), year, month, day, hour, minute, second)) {
      candidates.add(candidate);
    }
  }
  return Array.from(candidates).sort((left, right) => left - right);
}

function zonedWallToUtc(year, month, day, hour, minute, second, timeZone) {
  const candidates = zonedWallToUtcCandidates(year, month, day, hour, minute, second, timeZone);
  return candidates.length === 0 ? null : candidates[0];
}

export function coerceFromDate(value) {
  if (value === undefined) return Date.now();
  let milliseconds;
  if (value instanceof Date) milliseconds = value.getTime();
  else if (typeof value === 'number') milliseconds = value;
  else if (typeof value === 'string') milliseconds = Date.parse(value);
  else milliseconds = NaN;
  if (!Number.isFinite(milliseconds) || Math.abs(milliseconds) > 8640000000000000) {
    throwCronCage(CODE.INVALID_DATE, 'fromDate must be a valid Date, timestamp, or ISO date string');
  }
  return milliseconds;
}

function horizonWindow(thresholdMs, timeZone, policy) {
  const start = partsInZone(thresholdMs, timeZone);
  const endYear = start.year + policy.horizonYears;
  const cutoffDay = Math.min(start.day, daysInMonth(endYear, start.month));
  const zonedCutoff = zonedWallToUtc(endYear, start.month, cutoffDay, start.hour, start.minute, start.second, timeZone);
  const cutoffMs = zonedCutoff === null
    ? Date.UTC(endYear, start.month - 1, cutoffDay, start.hour, start.minute, start.second)
    : zonedCutoff;
  return { endYear, cutoffMs };
}

function nextRunOnce(parsed, times, thresholdMs, timeZone, horizon) {
  const start = partsInZone(thresholdMs, timeZone);
  const startSecondOfDay = start.hour * 3600 + start.minute * 60 + start.second;

  for (let year = start.year; year <= horizon.endYear; year += 1) {
    for (const month of parsed.fields.month.values) {
      if (year === start.year && month < start.month) continue;
      const dimension = daysInMonth(year, month);
      for (let day = 1; day <= dimension; day += 1) {
        if (year === start.year && month === start.month && day < start.day) continue;
        if (!cronDateMatches(parsed, year, month, day)) continue;
        const sameStartDate = year === start.year && month === start.month && day === start.day;
        const minimumSecondOfDay = sameStartDate ? startSecondOfDay : 0;
        for (const secondOfDay of times) {
          if (secondOfDay < minimumSecondOfDay) continue;
          const hour = Math.floor(secondOfDay / 3600);
          const minute = Math.floor((secondOfDay % 3600) / 60);
          const second = secondOfDay % 60;
          const timestamp = zonedWallToUtc(year, month, day, hour, minute, second, timeZone);
          if (timestamp === null) continue;
          if (timestamp >= horizon.cutoffMs) return null;
          if (timestamp >= thresholdMs) return timestamp;
        }
      }
    }
  }
  return null;
}

export function nextRuns(expression, count, fromDate, options) {
  const policy = resolvePolicy(options);
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0 || count > policy.maxNextRuns) {
    throwCronCage(CODE.COUNT_OUT_OF_RANGE, 'count must be a safe integer within the policy next-run cap', {
      detail: { maximum: policy.maxNextRuns }
    });
  }
  const parsed = parseCron(expression, policy);
  if (parsed.type === 'reboot') {
    throwCronCage(CODE.REBOOT_NOT_SCHEDULABLE, '@reboot does not have deterministic calendar fire times');
  }
  const timeZone = canonicalTimeZone(policy.timezone);
  if (!timeZone) throwCronCage(CODE.INVALID_TIMEZONE, 'timezone must be a valid IANA time zone name');
  const fromMs = coerceFromDate(fromDate);
  let threshold = Math.floor(fromMs / 1000) * 1000 + 1000;
  const horizon = horizonWindow(threshold, timeZone, policy);
  const times = timeOfDayValues(parsed);
  const output = [];
  while (output.length < count) {
    const timestamp = nextRunOnce(parsed, times, threshold, timeZone, horizon);
    if (timestamp === null) break;
    output.push(new Date(timestamp).toISOString());
    threshold = timestamp + 1000;
  }
  return deepFreeze(output);
}

function addTouchedWallHours(output, startWallMs, endWallMs) {
  if (!(endWallMs > startWallMs)) return;
  let cursor = Math.floor(startWallMs / 3600000) * 3600000;
  while (cursor < endWallMs) {
    output.add(new Date(cursor).getUTCHours());
    cursor += 3600000;
  }
}

export function dstHazardApplies(parsed, timeZone, fromMs, horizonYears) {
  const canonical = canonicalTimeZone(timeZone);
  if (!canonical || canonical === 'UTC') return false;
  const end = fromMs + horizonYears * 365 * DAY_MS + 2 * DAY_MS;
  const affectedHours = new Set();
  let previousOffset = offsetMinutesAt(fromMs, canonical);
  let previousTimestamp = fromMs;
  for (let timestamp = fromMs + 7 * DAY_MS; timestamp < end; timestamp += 7 * DAY_MS) {
    const currentOffset = offsetMinutesAt(timestamp, canonical);
    if (currentOffset !== previousOffset) {
      let low = previousTimestamp;
      let high = timestamp;
      while (high - low > 60000) {
        const middle = low + Math.floor((high - low) / 2);
        if (offsetMinutesAt(middle, canonical) === previousOffset) low = middle;
        else high = middle;
      }
      const before = offsetMinutesAt(high - 60000, canonical);
      const after = offsetMinutesAt(high + 60000, canonical);
      const firstWall = high + before * 60000;
      const secondWall = high + after * 60000;
      addTouchedWallHours(affectedHours, Math.min(firstWall, secondWall), Math.max(firstWall, secondWall));
    }
    previousOffset = currentOffset;
    previousTimestamp = timestamp;
  }
  if (affectedHours.size === 0) return false;
  for (const hour of parsed.fields.hour.values) {
    if (affectedHours.has(hour)) return true;
  }
  return false;
}
