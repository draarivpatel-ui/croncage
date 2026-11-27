import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCron, parseCron } from '../src/index.mjs';
import { assertCronError } from './helpers.mjs';

for (let code = 0; code <= 31; code += 1) {
  if (code === 9) continue;
  test('rejects C0 control character ' + code, () => {
    const expected = code === 10 || code === 13 ? 'CRONCAGE_INJECTION_CHARACTER' : 'CRONCAGE_CONTROL_CHARACTER';
    assertCronError(expected, () => parseCron('0 0 *' + String.fromCharCode(code) + '* *'));
  });
}

for (let code = 127; code <= 159; code += 1) {
  test('rejects delete or C1 control character ' + code, () => {
    assertCronError('CRONCAGE_CONTROL_CHARACTER', () => parseCron('0 0 *' + String.fromCharCode(code) + '* *'));
  });
}

const unicodeWhitespace = [
  '\u00A0', '\u1680', '\u2000', '\u2001', '\u2002', '\u2003', '\u2004', '\u2005', '\u2006', '\u2007', '\u2008', '\u2009', '\u200A', '\u2028', '\u2029', '\u202F', '\u205F', '\u3000', '\uFEFF'
];
for (const character of unicodeWhitespace) {
  test('rejects Unicode whitespace U+' + character.codePointAt(0).toString(16).toUpperCase(), () => {
    assertCronError('CRONCAGE_UNICODE_WHITESPACE', () => parseCron('0 0 *' + character + '* *'));
  });
}

const bidiControls = ['\u200E', '\u200F', '\u202A', '\u202B', '\u202C', '\u202D', '\u202E', '\u2066', '\u2067', '\u2068', '\u2069'];
for (const character of bidiControls) {
  test('rejects bidi control U+' + character.codePointAt(0).toString(16).toUpperCase(), () => {
    assert.equal(character.length > 0, true);
    assertCronError('CRONCAGE_BIDI_CONTROL', () => parseCron('0 0 *' + character + '* *'));
  });
}

const injectionCharacters = ['%', ';', '|', '`', '$', '&', '<', '>', '\\'];
for (const character of injectionCharacters) {
  test('rejects injection character ' + JSON.stringify(character), () => {
    assertCronError('CRONCAGE_INJECTION_CHARACTER', () => parseCron('0 0 *' + character + ' * *'));
  });
}

const injectionLines = [
  '0 0 * * *\nreboot',
  '0 0 * * *\recho hi',
  '0 0 * * * echo hi',
  '0 0 * * * /bin/sh -c id',
  '0 0 * * * touch proof',
  '0 0 * * * * echo extra',
  'MAILTO=root\n0 0 * * *',
  'SHELL=/bin/sh\n0 0 * * *',
  'PATH=/tmp\n0 0 * * *',
  '0 0 * * * MAILTO=root',
  '0 0 * * * $(id)',
  '0 0 * * * `id`',
  '0 0 * * * ; id',
  '0 0 * * * | id',
  '0 0 * * * && id',
  '0 0 * * * > /tmp/out'
];
for (const input of injectionLines) {
  test('rejects crontab command or environment injection ' + JSON.stringify(input), () => {
    assert.throws(() => parseCron(input), /./);
  });
}

for (const input of [' 0 0 * * *', '\t0 0 * * *', '0 0 * * * ', '0 0 * * *\t']) {
  test('rejects leading or trailing ASCII whitespace ' + JSON.stringify(input), () => {
    assertCronError('CRONCAGE_WHITESPACE', () => parseCron(input));
  });
}

test('accepts internal tabs as separators', () => {
  assert.equal(normalizeCron('0\t0\t*\t*\t*'), '0 0 * * *');
});

test('accepts repeated internal spaces as separators', () => {
  assert.equal(normalizeCron('0   0    *     *      *'), '0 0 * * *');
});

test('rejects expression over default length cap', () => {
  assertCronError('CRONCAGE_INPUT_TOO_LONG', () => parseCron('0'.repeat(257)));
});

test('accepts expression exactly at custom length cap', () => {
  const expression = '0 0 * * *';
  assert.equal(normalizeCron(expression, { maxExpressionLength: expression.length }), expression);
});

test('rejects expression one over custom length cap', () => {
  const expression = '0 0 * * *';
  assertCronError('CRONCAGE_INPUT_TOO_LONG', () => parseCron(expression, { maxExpressionLength: expression.length - 1 }));
});

test('rejects field over custom field cap', () => {
  const minuteList = Array.from({ length: 60 }, (unused, index) => index).join(',');
  assertCronError('CRONCAGE_FIELD_TOO_LONG', () => parseCron(minuteList + ' * * * *', {
    maxListItems: 100,
    maxFieldLength: 20
  }));
});

test('rejects list over item cap before duplicate analysis', () => {
  const minuteList = Array.from({ length: 81 }, () => '0').join(',');
  assertCronError('CRONCAGE_TOO_MANY_LIST_ITEMS', () => parseCron(minuteList + ' * * * *', { maxFieldLength: 256 }));
});

for (const count of [2, 3, 5, 10, 20, 40]) {
  test('rejects duplicate flooding list of size ' + count, () => {
    const minuteList = Array.from({ length: count }, () => '0').join(',');
    assertCronError('CRONCAGE_DUPLICATE_LIST_ITEM', () => parseCron(minuteList + ' * * * *'));
  });
}

for (const input of ['0,0 * * * *', '1-5,3 * * * *', '*,0 * * * *', '0-10/2,4 * * * *']) {
  test('rejects redundant overlapping list ' + input, () => {
    assertCronError('CRONCAGE_DUPLICATE_LIST_ITEM', () => parseCron(input));
  });
}

test('rejects unpaired high surrogate', () => {
  assertCronError('CRONCAGE_UNPAIRED_SURROGATE', () => parseCron('0 0 *\uD800* *'));
});

test('rejects unpaired low surrogate', () => {
  assertCronError('CRONCAGE_UNPAIRED_SURROGATE', () => parseCron('0 0 *\uDC00* *'));
});

test('rejects non-ASCII letters as syntax confusion', () => {
  assertCronError('CRONCAGE_INVALID_INPUT', () => parseCron('0 0 * J\u0416N *'));
});

test('rejects macros with trailing command text', () => {
  assertCronError('CRONCAGE_CRONTAB_COMMAND', () => parseCron('@daily /bin/id'));
});

test('rejects macros when macros are disabled', () => {
  assertCronError('CRONCAGE_POLICY_DENIED', () => parseCron('@daily', { allowMacros: false }));
});

test('rejects unknown macros', () => {
  assertCronError('CRONCAGE_UNKNOWN_MACRO', () => parseCron('@sometimes'));
});

test('normalizes rather than trims hostile whitespace', () => {
  assert.throws(() => normalizeCron('0 0 * * *\u0020'), (error) => error.code === 'CRONCAGE_WHITESPACE');
});

test('rejects valid astral characters as non-ASCII input', () => {
  assertCronError('CRONCAGE_INVALID_INPUT', () => parseCron('0 0 * J\uD83D\uDE00N *'));
});

test('expression cap counts UTF-8 bytes rather than UTF-16 units', () => {
  const expression = '0 0 * * *\uD83D\uDE00';
  assertCronError('CRONCAGE_INPUT_TOO_LONG', () => parseCron(expression, { maxExpressionLength: 12 }));
});
