/* Small internal utilities. No dependency or host specific API appears here. */

export function isObjectLike(value) {
  return value !== null && (typeof value === 'object' || typeof value === 'function');
}

export function copyOwnOptions(input, allowedKeys, label, invalidOptions) {
  if (input === undefined) return {};
  if (!isObjectLike(input) || Array.isArray(input)) {
    invalidOptions(label + ' must be an object');
  }
  const allowed = new Set(allowedKeys);
  const copy = {};
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) invalidOptions(label + ' contains unknown option ' + key, key);
    copy[key] = input[key];
  }
  for (const key of allowedKeys) {
    if (!Object.prototype.hasOwnProperty.call(input, key) && key in input) {
      invalidOptions(label + ' must use own properties rather than inherited properties', key);
    }
  }
  return copy;
}

export function booleanOption(value, fallback, field, invalidOptions) {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') invalidOptions(field + ' must be a boolean', field);
  return value;
}

export function integerOption(value, fallback, min, max, field, invalidOptions) {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    invalidOptions(field + ' must be a safe integer between ' + min + ' and ' + max, field);
  }
  return value;
}

export function deepFreeze(value, seen) {
  if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return value;
  const visited = seen || new Set();
  if (visited.has(value)) return value;
  visited.add(value);
  if (typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key], visited);
  }
  return Object.freeze(value);
}

export function makeFinding(code, severity, message, extra) {
  const finding = {
    code,
    severity,
    message: String(message)
  };
  if (extra && typeof extra === 'object') {
    if (Object.prototype.hasOwnProperty.call(extra, 'field')) finding.field = extra.field;
    if (Object.prototype.hasOwnProperty.call(extra, 'offset')) finding.offset = extra.offset;
    if (Object.prototype.hasOwnProperty.call(extra, 'detail')) finding.detail = extra.detail;
  }
  return finding;
}

export function pushFinding(findings, finding, maxFindings, state) {
  if (state.capped) return false;
  if (findings.length >= maxFindings) {
    state.capped = true;
    findings.push(makeFinding(
      'CRONCAGE_FINDINGS_CAP',
      'critical',
      'finding cap reached; audit fails closed before further inspection',
      { detail: { maxFindings } }
    ));
    return false;
  }
  findings.push(finding);
  return true;
}

export function summarizeFindings(findings) {
  const summary = { critical: 0, high: 0, medium: 0, low: 0, info: 0, total: findings.length };
  for (const finding of findings) {
    if (Object.prototype.hasOwnProperty.call(summary, finding.severity)) summary[finding.severity] += 1;
  }
  return summary;
}

export function neutralizeTerminal(value) {
  const text = String(value);
  let output = '';
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code === 9) {
      output += ' ';
    } else if (code < 32 || (code >= 127 && code <= 159)) {
      output += '?';
    } else if ((code >= 0x200E && code <= 0x200F) || (code >= 0x202A && code <= 0x202E) || (code >= 0x2066 && code <= 0x2069) || code === 0x2028 || code === 0x2029) {
      output += '?';
    } else {
      output += text[index];
    }
  }
  return output;
}

export function utf8ByteLength(text) {
  const input = String(text);
  let bytes = 0;
  for (let index = 0; index < input.length; index += 1) {
    const code = input.charCodeAt(index);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xD800 && code <= 0xDBFF) {
      const next = input.charCodeAt(index + 1);
      if (next >= 0xDC00 && next <= 0xDFFF) {
        bytes += 4;
        index += 1;
      } else {
        bytes += 3;
      }
    } else if (code >= 0xDC00 && code <= 0xDFFF) {
      bytes += 3;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

export function isValidTimeZone(timeZone) {
  if (typeof timeZone !== 'string' || timeZone.length === 0 || timeZone.length > 64) return false;
  if (!/^[A-Za-z0-9][A-Za-z0-9_+\-/]*$/.test(timeZone)) return false;
  if (timeZone.includes('..') || timeZone.includes('//')) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(0);
    return true;
  } catch {
    return false;
  }
}

export function canonicalTimeZone(timeZone) {
  if (!isValidTimeZone(timeZone)) return null;
  if (timeZone === 'UTC') return 'UTC';
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

export function fnv1a32(text) {
  let hash = 0x811C9DC5;
  const input = String(text);
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}
