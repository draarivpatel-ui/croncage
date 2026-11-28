import { CODE, throwCronCage } from './errors.mjs';
import { parseCron } from './parser.mjs';
import { resolvePolicy } from './policy.mjs';
import { canonicalTimeZone, deepFreeze } from './utils.mjs';

const DAY_MS = 86400000;
const MAX_MS_PER_CALENDAR_YEAR = 366 * DAY_MS;
const HORIZON_SCAN_MARGIN_MS = 2 * DAY_MS;
const MIN_TIMESTAMP_MS = -8640000000000000;
const MAX_TIMESTAMP_MS = 8640000000000000;
const MAX_TRANSITION_SCAN_PROBES = 20480;
const MAX_TZ_OFFSET_MS = 26 * 3600000;
const MAX_CALENDAR_SCAN_ITERATIONS = 200000;
const PROFILE_CACHE_LIMIT = 512;
const FORMATTER_CACHE_LIMIT = 128;
const TIMEZONE_CACHE_LIMIT = 128;
const profileCache = new Map();
const formatterCache = new Map();
const canonicalTimeZoneCache = new Map();

function daysInMonth(year, month) {
  if (month === 2) {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return leap ? 29 : 28;
  }
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

function daysFromCivil(year, month, day) {
  const adjustedYear = year - (month <= 2 ? 1 : 0);
  const era = Math.floor(adjustedYear / 400);
  const yearOfEra = adjustedYear - era * 400;
  const shiftedMonth = (month + 9) % 12;
  const dayOfYear = Math.floor((153 * shiftedMonth + 2) / 5) + day - 1;
  const dayOfEra = yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear;
  return era * 146097 + dayOfEra - 719468;
}

function utcTimeMs(year, month, day, hour, minute, second) {
  return (((daysFromCivil(year, month, day) * 24 + hour) * 60 + minute) * 60 + second) * 1000;
}

function isRepresentableTimestamp(timestamp) {
  return Number.isFinite(timestamp) && timestamp >= MIN_TIMESTAMP_MS && timestamp <= MAX_TIMESTAMP_MS;
}

function clampTimestamp(timestamp) {
  if (!Number.isFinite(timestamp)) return timestamp;
  return Math.min(MAX_TIMESTAMP_MS, Math.max(MIN_TIMESTAMP_MS, timestamp));
}

function addClampedTimestamp(timestamp, deltaMs) {
  return clampTimestamp(timestamp + deltaMs);
}

function horizonScanSpanMs(horizonYears) {
  return horizonYears * MAX_MS_PER_CALENDAR_YEAR + HORIZON_SCAN_MARGIN_MS;
}

function utcDayOfWeek(year, month, day) {
  return ((daysFromCivil(year, month, day) + 4) % 7 + 7) % 7;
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

function firstSortedIndexAtOrAfter(values, value) {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (values[middle] < value) low = middle + 1;
    else high = middle;
  }
  return low;
}

function cacheSetLimited(map, key, value, limit) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  if (map.size > limit) {
    const oldest = map.keys().next().value;
    map.delete(oldest);
  }
}

function canonicalTimeZoneCached(timeZone) {
  if (timeZone === 'UTC') return 'UTC';
  if (canonicalTimeZoneCache.has(timeZone)) return canonicalTimeZoneCache.get(timeZone);
  const canonical = canonicalTimeZone(timeZone);
  cacheSetLimited(canonicalTimeZoneCache, timeZone, canonical, TIMEZONE_CACHE_LIMIT);
  return canonical;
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

function maximumRunsPerHourUtc(timestamps) {
  if (timestamps.length === 0) return 0;
  let right = 0;
  let maximum = 0;
  for (let left = 0; left < timestamps.length; left += 1) {
    if (right < left) right = left;
    const end = timestamps[left] + 3600000;
    while (right < timestamps.length && timestamps[right] < end) right += 1;
    const count = right - left;
    if (count > maximum) maximum = count;
  }
  return maximum;
}

function offsetTransitionsInWindow(timeZone, startMs, endMs) {
  if (!(endMs > startMs)) return [];
  const transitions = [];
  const stepMs = 12 * 3600000;
  const probeCount = Math.ceil((endMs - startMs) / stepMs);
  if (!Number.isSafeInteger(probeCount) || probeCount > MAX_TRANSITION_SCAN_PROBES) {
    throwCronCage(CODE.RESOURCE_LIMIT, 'timezone transition scan exceeds the hard iteration bound');
  }
  let previousTimestamp = startMs;
  let previousOffset = offsetSecondsAt(startMs, timeZone);
  for (let probeIndex = 1; probeIndex <= probeCount; probeIndex += 1) {
    const probe = startMs + probeIndex * stepMs;
    const currentTimestamp = Math.min(probe, endMs);
    const currentOffset = offsetSecondsAt(currentTimestamp, timeZone);
    if (currentOffset !== previousOffset) {
      let low = Math.floor(previousTimestamp / 1000);
      let high = Math.ceil(currentTimestamp / 1000);
      while (high - low > 1) {
        const middle = Math.floor((low + high) / 2);
        if (offsetSecondsAt(middle * 1000, timeZone) === previousOffset) low = middle;
        else high = middle;
      }
      const timestamp = high * 1000;
      const beforeOffset = offsetSecondsAt(timestamp - 1000, timeZone);
      const afterOffset = offsetSecondsAt(timestamp, timeZone);
      if (beforeOffset !== afterOffset) transitions.push({ timestamp, beforeOffset, afterOffset });
    }
    if (currentTimestamp >= endMs) break;
    previousTimestamp = currentTimestamp;
    previousOffset = currentOffset;
  }
  return transitions;
}

function enumerateWallEvents(parsed, times, startWallMs, endWallMs) {
  const output = [];
  const firstDay = Math.floor(startWallMs / DAY_MS) * DAY_MS;
  const lastDay = Math.floor(endWallMs / DAY_MS) * DAY_MS;
  for (let serial = firstDay; serial <= lastDay; serial += DAY_MS) {
    const date = new Date(serial);
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth() + 1;
    const day = date.getUTCDate();
    if (!cronDateMatches(parsed, year, month, day)) continue;
    for (const secondOfDay of times) {
      const wallMs = serial + secondOfDay * 1000;
      if (wallMs >= startWallMs && wallMs <= endWallMs) output.push(wallMs);
    }
  }
  output.sort((left, right) => left - right);
  return output;
}

function utcInstantsForWallEvents(wallEvents, timeZone) {
  const seen = new Set();
  const output = [];
  for (const wallMs of wallEvents) {
    const date = new Date(wallMs);
    const timestamp = zonedWallToUtc(
      date.getUTCFullYear(),
      date.getUTCMonth() + 1,
      date.getUTCDate(),
      date.getUTCHours(),
      date.getUTCMinutes(),
      date.getUTCSeconds(),
      timeZone
    );
    if (timestamp !== null && !seen.has(timestamp)) {
      seen.add(timestamp);
      output.push(timestamp);
    }
  }
  output.sort((left, right) => left - right);
  return output;
}

function utcInstantsForForwardWallEvents(wallEvents, transition) {
  const beforeMs = transition.beforeOffset * 1000;
  const afterMs = transition.afterOffset * 1000;
  const gapStartWall = transition.timestamp + beforeMs;
  const gapEndWall = transition.timestamp + afterMs;
  const seen = new Set();
  const output = [];
  for (const wallMs of wallEvents) {
    let timestamp = null;
    if (wallMs < gapStartWall) timestamp = wallMs - beforeMs;
    else if (wallMs >= gapEndWall) timestamp = wallMs - afterMs;
    if (timestamp !== null && !seen.has(timestamp)) {
      seen.add(timestamp);
      output.push(timestamp);
    }
  }
  output.sort((left, right) => left - right);
  return output;
}

function transitionScanIsIsolated(transitions, transitionIndex, radiusMs) {
  const timestamp = transitions[transitionIndex].timestamp;
  for (let index = 0; index < transitions.length; index += 1) {
    if (index === transitionIndex) continue;
    if (Math.abs(transitions[index].timestamp - timestamp) <= radiusMs + 3600000) return false;
  }
  return true;
}

function realTimeFrequencyMetrics(parsed, times, timeZone, policy, fromMs, staticMinIntervalSeconds, staticMaxRunsPerHour) {
  if (timeZone === 'UTC' || (staticMinIntervalSeconds <= 1 && staticMaxRunsPerHour >= 3600)) {
    return { minIntervalSeconds: staticMinIntervalSeconds, maxRunsPerHour: staticMaxRunsPerHour };
  }
  const horizon = horizonWindow(fromMs, timeZone, policy);
  const transitionEndMs = Math.min(horizon.cutoffMs, horizon.scanCutoffMs);
  const transitions = offsetTransitionsInWindow(timeZone, fromMs, transitionEndMs);
  let minIntervalMs = staticMinIntervalSeconds * 1000;
  let maxRunsPerHour = staticMaxRunsPerHour;
  const staticMinIntervalMs = staticMinIntervalSeconds * 1000;
  for (let transitionIndex = 0; transitionIndex < transitions.length; transitionIndex += 1) {
    const transition = transitions[transitionIndex];
    const shiftSeconds = transition.afterOffset - transition.beforeOffset;
    if (shiftSeconds <= 0) continue;
    const shiftMs = shiftSeconds * 1000;
    const beforeWall = transition.timestamp + transition.beforeOffset * 1000;
    const afterWall = transition.timestamp + transition.afterOffset * 1000;
    const firstWall = Math.min(beforeWall, afterWall);
    const lastWall = Math.max(beforeWall, afterWall);

    const intervalRadius = staticMinIntervalMs + shiftMs + 1000;
    const rollingRadius = 3600000;
    const scanRadius = Math.max(intervalRadius, rollingRadius);
    const scanWalls = enumerateWallEvents(parsed, times, firstWall - scanRadius, lastWall + scanRadius);
    const scanInstants = transitionScanIsIsolated(transitions, transitionIndex, scanRadius)
      ? utcInstantsForForwardWallEvents(scanWalls, transition)
      : utcInstantsForWallEvents(scanWalls, timeZone);
    for (let index = 1; index < scanInstants.length; index += 1) {
      const gap = scanInstants[index] - scanInstants[index - 1];
      if (gap < minIntervalMs) minIntervalMs = gap;
    }

    const rollingMaximum = maximumRunsPerHourUtc(scanInstants);
    if (rollingMaximum > maxRunsPerHour) maxRunsPerHour = rollingMaximum;
    if (minIntervalMs <= 1000 && maxRunsPerHour >= 3600) break;
  }
  return { minIntervalSeconds: Math.round(minIntervalMs / 1000), maxRunsPerHour };
}

function estimateFrequencyCore(expression, options, fromMs) {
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
      timezone: canonicalTimeZoneCached(policy.timezone) || 'UTC'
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
      timezone: canonicalTimeZoneCached(policy.timezone) || 'UTC'
    });
  }
  const intraday = minimumIntradayGap(times);
  const first = times[0];
  const last = times[times.length - 1];
  const crossDay = 86400 - last + (profile.minGapDays - 1) * 86400 + first;
  const staticMinIntervalSeconds = intraday === null ? crossDay : Math.min(intraday, crossDay);
  const staticMaxRunsPerHour = maximumRunsPerHour(times, profile.minGapDays === 1);
  const timeZone = canonicalTimeZoneCached(policy.timezone) || 'UTC';
  const realTime = realTimeFrequencyMetrics(
    parsed,
    times,
    timeZone,
    policy,
    fromMs === undefined ? Date.now() : fromMs,
    staticMinIntervalSeconds,
    staticMaxRunsPerHour
  );
  return deepFreeze({
    expression: parsed.normalized,
    hasSeconds: parsed.hasSeconds,
    possible: true,
    reboot: false,
    timesPerDay: times.length,
    minIntervalSeconds: realTime.minIntervalSeconds,
    maxRunsPerHour: realTime.maxRunsPerHour,
    maxRunsPerDay: times.length,
    activeDateMinGapDays: profile.minGapDays,
    activeDaysPer400Years: profile.activeDaysPer400Years,
    horizonYears: policy.horizonYears,
    timezone: timeZone
  });
}

export function estimateFrequency(expression, options, fromMs) {
  return estimateFrequencyCore(expression, options, fromMs);
}

export function estimateFrequencyForAudit(expression, options, fromMs) {
  return estimateFrequencyCore(expression, options, fromMs);
}

function formatterFor(timeZone) {
  const key = canonicalTimeZoneCached(timeZone) || 'UTC';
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
      hourCycle: 'h23',
      era: 'short'
    });
    cacheSetLimited(formatterCache, key, formatter, FORMATTER_CACHE_LIMIT);
  }
  return formatter;
}

function partsInZone(timestamp, timeZone) {
  if (!isRepresentableTimestamp(timestamp)) return null;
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
  let era = '';
  for (const part of parts) {
    if (part.type === 'year') output.year = Number(part.value);
    else if (part.type === 'era') era = part.value;
    else if (part.type === 'month') output.month = Number(part.value);
    else if (part.type === 'day') output.day = Number(part.value);
    else if (part.type === 'hour') output.hour = Number(part.value) % 24;
    else if (part.type === 'minute') output.minute = Number(part.value);
    else if (part.type === 'second') output.second = Number(part.value);
  }
  if (era.charAt(0).toUpperCase() === 'B') output.year = 1 - output.year;
  return output;
}

function sameWallParts(parts, year, month, day, hour, minute, second) {
  return parts.year === year && parts.month === month && parts.day === day &&
    parts.hour === hour && parts.minute === minute && parts.second === second;
}

function offsetSecondsAt(timestamp, timeZone) {
  if (timeZone === 'UTC') return 0;
  if (!isRepresentableTimestamp(timestamp)) return NaN;
  const floored = clampTimestamp(Math.floor(timestamp / 1000) * 1000);
  const parts = partsInZone(floored, timeZone);
  if (parts === null) return NaN;
  const wallAsUtc = utcTimeMs(parts.year, parts.month, parts.day, parts.hour, parts.minute, parts.second);
  return (wallAsUtc - floored) / 1000;
}

function zonedWallToUtcCandidates(year, month, day, hour, minute, second, timeZone) {
  const wallAsUtc = utcTimeMs(year, month, day, hour, minute, second);
  if (!Number.isFinite(wallAsUtc)) return [];
  if (timeZone === 'UTC') return isRepresentableTimestamp(wallAsUtc) ? [wallAsUtc] : [];
  const offsets = new Set();
  for (const deltaHours of [-36, -18, 0, 18, 36]) {
    const probe = wallAsUtc + deltaHours * 3600000;
    if (!isRepresentableTimestamp(probe)) continue;
    const offset = offsetSecondsAt(probe, timeZone);
    if (Number.isFinite(offset)) offsets.add(offset);
  }
  const candidates = new Set();
  for (const offset of offsets) {
    const candidate = wallAsUtc - offset * 1000;
    if (!isRepresentableTimestamp(candidate)) continue;
    const parts = partsInZone(candidate, timeZone);
    if (parts !== null && sameWallParts(parts, year, month, day, hour, minute, second)) {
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
  if (start === null) {
    return { endYear: -Infinity, cutoffMs: Number.POSITIVE_INFINITY, scanCutoffMs: MIN_TIMESTAMP_MS };
  }
  const endYear = start.year + policy.horizonYears;
  const cutoffDay = Math.min(start.day, daysInMonth(endYear, start.month));
  const zonedCutoff = zonedWallToUtc(endYear, start.month, cutoffDay, start.hour, start.minute, start.second, timeZone);
  const fallbackCutoff = utcTimeMs(endYear, start.month, cutoffDay, start.hour, start.minute, start.second);
  let cutoffMs = zonedCutoff;
  if (cutoffMs === null) {
    if (!Number.isFinite(fallbackCutoff) || fallbackCutoff > MAX_TIMESTAMP_MS) cutoffMs = Number.POSITIVE_INFINITY;
    else if (fallbackCutoff < MIN_TIMESTAMP_MS) cutoffMs = Number.NEGATIVE_INFINITY;
    else cutoffMs = fallbackCutoff;
  }
  const scanCutoffMs = addClampedTimestamp(thresholdMs, horizonScanSpanMs(policy.horizonYears));
  return { endYear, cutoffMs, scanCutoffMs };
}

function consumeCalendarIteration(budget) {
  budget.used += 1;
  if (budget.used > MAX_CALENDAR_SCAN_ITERATIONS) {
    throwCronCage(CODE.RESOURCE_LIMIT, 'calendar scan exceeds the hard iteration bound');
  }
}

function nextRunOnce(parsed, times, thresholdMs, timeZone, horizon, calendarBudget) {
  const start = partsInZone(thresholdMs, timeZone);
  if (start === null) return null;
  const startSecondOfDay = start.hour * 3600 + start.minute * 60 + start.second;
  const endMs = Math.min(horizon.cutoffMs, horizon.scanCutoffMs);
  const wallCutoffMs = endMs + MAX_TZ_OFFSET_MS;

  const months = parsed.fields.month.values;
  for (let year = start.year; year <= horizon.endYear; year += 1) {
    consumeCalendarIteration(calendarBudget);
    const firstMonthIndex = year === start.year ? firstSortedIndexAtOrAfter(months, start.month) : 0;
    for (let monthIndex = firstMonthIndex; monthIndex < months.length; monthIndex += 1) {
      consumeCalendarIteration(calendarBudget);
      const month = months[monthIndex];
      const dimension = daysInMonth(year, month);
      const firstDay = year === start.year && month === start.month ? start.day : 1;
      for (let day = firstDay; day <= dimension; day += 1) {
        consumeCalendarIteration(calendarBudget);
        if (utcTimeMs(year, month, day, 0, 0, 0) > wallCutoffMs) return null;
        if (!cronDateMatches(parsed, year, month, day)) continue;
        const sameStartDate = year === start.year && month === start.month && day === start.day;
        const firstTimeIndex = sameStartDate ? firstSortedIndexAtOrAfter(times, startSecondOfDay) : 0;
        for (let timeIndex = firstTimeIndex; timeIndex < times.length; timeIndex += 1) {
          consumeCalendarIteration(calendarBudget);
          const secondOfDay = times[timeIndex];
          const hour = Math.floor(secondOfDay / 3600);
          const minute = Math.floor((secondOfDay % 3600) / 60);
          const second = secondOfDay % 60;
          const wallAsUtc = utcTimeMs(year, month, day, hour, minute, second);
          if (wallAsUtc > wallCutoffMs) return null;
          const timestamp = zonedWallToUtc(year, month, day, hour, minute, second, timeZone);
          if (timestamp === null) continue;
          if (timestamp >= horizon.cutoffMs || timestamp > horizon.scanCutoffMs) return null;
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
  const timeZone = canonicalTimeZoneCached(policy.timezone);
  if (!timeZone) throwCronCage(CODE.INVALID_TIMEZONE, 'timezone must be a valid IANA time zone name');
  const fromMs = coerceFromDate(fromDate);
  let threshold = Math.floor(fromMs / 1000) * 1000 + 1000;
  if (!isRepresentableTimestamp(threshold)) return deepFreeze([]);
  const horizon = horizonWindow(threshold, timeZone, policy);
  const times = timeOfDayValues(parsed);
  const output = [];
  const calendarBudget = { used: 0 };
  while (output.length < count) {
    const timestamp = nextRunOnce(parsed, times, threshold, timeZone, horizon, calendarBudget);
    if (timestamp === null) break;
    output.push(new Date(timestamp).toISOString());
    if (timestamp >= MAX_TIMESTAMP_MS) break;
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
  const canonical = canonicalTimeZoneCached(timeZone);
  if (!canonical || canonical === 'UTC') return false;
  const end = addClampedTimestamp(fromMs, horizonScanSpanMs(horizonYears));
  const affectedHours = new Set();
  let previousOffset = offsetSecondsAt(fromMs, canonical);
  let previousTimestamp = fromMs;
  for (let timestamp = fromMs + 7 * DAY_MS; timestamp < end; timestamp += 7 * DAY_MS) {
    const currentOffset = offsetSecondsAt(timestamp, canonical);
    if (currentOffset !== previousOffset) {
      let low = previousTimestamp;
      let high = timestamp;
      while (high - low > 1000) {
        const middle = low + Math.floor((high - low) / 2);
        if (offsetSecondsAt(middle, canonical) === previousOffset) low = middle;
        else high = middle;
      }
      const before = offsetSecondsAt(high - 1000, canonical);
      const after = offsetSecondsAt(high, canonical);
      const firstWall = high + before * 1000;
      const secondWall = high + after * 1000;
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
