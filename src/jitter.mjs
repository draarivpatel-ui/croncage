import { CODE, throwCronCage } from './errors.mjs';
import { parseCron } from './parser.mjs';
import { resolvePolicy } from './policy.mjs';
import { fnv1a32 } from './utils.mjs';

export function suggestJitteredCron(expression, seed, options) {
  const policy = resolvePolicy(options);
  const parsed = parseCron(expression, policy);
  if (parsed.type === 'reboot') return parsed.normalized;
  if (seed !== undefined && typeof seed !== 'string' && typeof seed !== 'number') {
    throwCronCage(CODE.INVALID_INPUT, 'jitter seed must be a string or number');
  }
  const seedText = seed === undefined ? '' : String(seed);
  if (seedText.length > 128) {
    throwCronCage(CODE.INVALID_INPUT, 'jitter seed exceeds 128 characters', { detail: { length: seedText.length } });
  }
  const minute = parsed.fields.minute;
  if (minute.kind !== 'values' && !(minute.kind === 'all' && minute.values.length === 1)) {
    if (!(minute.values.length === 1 && minute.values[0] === 0)) return parsed.normalized;
  }
  if (minute.values.length !== 1 || minute.values[0] !== 0) return parsed.normalized;

  const hash = fnv1a32(parsed.normalized + '|' + seedText);
  const jitteredMinute = 1 + (hash % 59);
  const parts = parsed.normalized.split(' ');
  const minuteIndex = parsed.hasSeconds ? 1 : 0;
  parts[minuteIndex] = String(jitteredMinute);
  if (parsed.hasSeconds && parsed.fields.second.values.length === 1 && parsed.fields.second.values[0] === 0) {
    parts[0] = String((hash >>> 6) % 60);
  }
  return parts.join(' ');
}
