import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCron, parseCron } from '../src/index.mjs';
import { assertCronError } from './helpers.mjs';

for (let minute = 0; minute <= 59; minute += 1) {
  test('parses minute value ' + minute, () => {
    const expression = minute + ' 0 1 1 *';
    assert.equal(normalizeCron(expression), expression);
    assert.deepEqual(parseCron(expression).fields.minute.values, [minute]);
  });
}

for (let hour = 0; hour <= 23; hour += 1) {
  test('parses hour value ' + hour, () => {
    const expression = '0 ' + hour + ' 1 1 *';
    assert.equal(normalizeCron(expression), expression);
    assert.deepEqual(parseCron(expression).fields.hour.values, [hour]);
  });
}

for (let day = 1; day <= 31; day += 1) {
  test('parses day-of-month value ' + day, () => {
    const expression = '0 0 ' + day + ' 1 *';
    assert.equal(normalizeCron(expression), expression);
    assert.deepEqual(parseCron(expression).fields.dayOfMonth.values, [day]);
  });
}

for (let month = 1; month <= 12; month += 1) {
  test('parses numeric month value ' + month, () => {
    const expression = '0 0 1 ' + month + ' *';
    assert.equal(normalizeCron(expression), expression);
    assert.deepEqual(parseCron(expression).fields.month.values, [month]);
  });
}

for (let weekday = 0; weekday <= 7; weekday += 1) {
  test('parses weekday value ' + weekday + ' with Sunday normalization', () => {
    const expected = weekday === 7 ? 0 : weekday;
    const parsed = parseCron('0 0 1 1 ' + weekday);
    assert.deepEqual(parsed.fields.dayOfWeek.values, [expected]);
    assert.equal(parsed.normalized, '0 0 1 1 ' + expected);
  });
}

for (let second = 0; second <= 59; second += 1) {
  test('parses seconds value ' + second + ' when enabled', () => {
    const expression = second + ' 0 0 1 1 *';
    const parsed = parseCron(expression, 'highFreq');
    assert.equal(parsed.hasSeconds, true);
    assert.deepEqual(parsed.fields.second.values, [second]);
    assert.equal(parsed.normalized, expression);
  });
}

const monthNames = [
  ['JAN', 1], ['FEB', 2], ['MAR', 3], ['APR', 4], ['MAY', 5], ['JUN', 6],
  ['JUL', 7], ['AUG', 8], ['SEP', 9], ['OCT', 10], ['NOV', 11], ['DEC', 12]
];
for (const [name, value] of monthNames) {
  test('normalizes month name ' + name, () => {
    assert.equal(normalizeCron('0 0 1 ' + name + ' *'), '0 0 1 ' + value + ' *');
  });
  test('normalizes lowercase month name ' + name.toLowerCase(), () => {
    assert.equal(normalizeCron('0 0 1 ' + name.toLowerCase() + ' *'), '0 0 1 ' + value + ' *');
  });
}

const weekdayNames = [
  ['SUN', 0], ['MON', 1], ['TUE', 2], ['WED', 3], ['THU', 4], ['FRI', 5], ['SAT', 6]
];
for (const [name, value] of weekdayNames) {
  test('normalizes weekday name ' + name, () => {
    assert.equal(normalizeCron('0 0 1 1 ' + name), '0 0 1 1 ' + value);
  });
  test('normalizes lowercase weekday name ' + name.toLowerCase(), () => {
    assert.equal(normalizeCron('0 0 1 1 ' + name.toLowerCase()), '0 0 1 1 ' + value);
  });
}

const validShapes = [
  ['* * * * *', '* * * * *'],
  ['*/1 * * * *', '*/1 * * * *'],
  ['*/15 * * * *', '*/15 * * * *'],
  ['0/15 * * * *', null],
  ['1-5 * * * *', '1-5 * * * *'],
  ['1-5/2 * * * *', '1-5/2 * * * *'],
  ['0,15,30,45 * * * *', '0,15,30,45 * * * *'],
  ['5-5 * * * *', '5-5 * * * *'],
  ['0 0 1 1 *', '0 0 1 1 *'],
  ['0 0 1,15 * *', '0 0 1,15 * *'],
  ['0 0 * JAN-MAR MON-FRI', '0 0 * 1-3 1-5'],
  ['0 0 * */2 */2', '0 0 * */2 */2'],
  ['00 00 01 01 00', '0 0 1 1 0'],
  ['0\t0\t1\t1\t0', '0 0 1 1 0'],
  ['0  0   1    1     0', '0 0 1 1 0'],
  ['30 4 29 2 *', '30 4 29 2 *'],
  ['59 23 31 12 6', '59 23 31 12 6'],
  ['0-59/17 0-23/5 1-31/7 1-12/5 0-6/2', '0-59/17 0-23/5 1-31/7 1-12/5 0-6/2']
];
for (const [input, expected] of validShapes) {
  test('shape case ' + input, () => {
    if (expected === null) assertCronError('CRONCAGE_INVALID_STEP', () => parseCron(input));
    else assert.equal(normalizeCron(input), expected);
  });
}

const macroCases = [
  ['@yearly', '0 0 1 1 *'],
  ['@annually', '0 0 1 1 *'],
  ['@monthly', '0 0 1 * *'],
  ['@weekly', '0 0 * * 0'],
  ['@daily', '0 0 * * *'],
  ['@midnight', '0 0 * * *'],
  ['@hourly', '0 * * * *']
];
for (const [macro, expected] of macroCases) {
  test('expands macro ' + macro, () => {
    const parsed = parseCron(macro);
    assert.equal(parsed.normalized, expected);
    assert.equal(parsed.macro, macro);
  });
  test('expands uppercase macro ' + macro.toUpperCase(), () => {
    assert.equal(normalizeCron(macro.toUpperCase()), expected);
  });
}

const malformed = [
  '',
  '*',
  '* *',
  '* * *',
  '* * * * * * *',
  '0 0 0 * *',
  '0 0 32 * *',
  '0 0 * 0 *',
  '0 0 * 13 *',
  '0 0 * * 8',
  '60 * * * *',
  '* 24 * * *',
  '-1 * * * *',
  '+1 * * * *',
  '1.5 * * * *',
  'x * * * *',
  'JAN * * * *',
  '0 0 * FOO *',
  '0 0 * * XYZ',
  '1--2 * * * *',
  '1- * * * *',
  '-2 * * * *',
  '1/2 * * * *',
  '/2 * * * *',
  '*/0 * * * *',
  '*/999 * * * *',
  '*/x * * * *',
  '*//2 * * * *',
  '1,,2 * * * *',
  ',1 * * * *',
  '1, * * * *',
  '1,1 * * * *',
  '1-3,2 * * * *',
  '*,1 * * * *',
  '5-1 * * * *',
  '50-10 * * * *',
  '0 0 * * 5-2',
  '0 0 L * *',
  '0 0 15W * *',
  '0 0 * * 5#3',
  '0 0 ? * *',
  '@every 5m',
  '@reboot'
];
for (const input of malformed) {
  test('rejects malformed or disabled input ' + JSON.stringify(input), () => {
    assert.equal(typeof parseCron === 'function', true);
    assert.throws(() => parseCron(input), /./);
  });
}


test('normalizes list order deterministically', () => {
  assert.equal(normalizeCron('30,0 * * * *'), '0,30 * * * *');
  assert.equal(normalizeCron('5-10,1 * * * *'), '1,5-10 * * * *');
});

test('parse result is deeply frozen', () => {
  const parsed = parseCron('1,2 3 4 5 6');
  assert.equal(Object.isFrozen(parsed), true);
  assert.equal(Object.isFrozen(parsed.fields), true);
  assert.equal(Object.isFrozen(parsed.fields.minute), true);
  assert.equal(Object.isFrozen(parsed.fields.minute.values), true);
  assert.throws(() => {
    parsed.fields.minute.values.push(9);
  }, TypeError);
});

test('parse result exposes Vixie restriction metadata', () => {
  const parsed = parseCron('0 0 15 * 1');
  assert.equal(parsed.domRestricted, true);
  assert.equal(parsed.dowRestricted, true);
  assert.equal(parsed.domDowBothRestricted, true);
  assert.equal(parsed.dialect, 'vixie');
});
