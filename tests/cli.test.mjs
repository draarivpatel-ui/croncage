import test from 'node:test';
import assert from 'node:assert/strict';
import { runCli } from './helpers.mjs';

test('CLI version is exact', () => {
  const result = runCli(['--version']);
  assert.equal(result.status, 0);
  assert.equal(result.stdout.trim(), 'croncage 1.0.0');
});

test('CLI help exits successfully', () => {
  const result = runCli(['--help']);
  assert.equal(result.status, 0);
  assert.equal(result.stdout.includes('audit'), true);
  assert.equal(result.stdout.includes('--policy'), true);
});

for (const args of [[], ['help'], ['-h']]) {
  test('CLI help form ' + JSON.stringify(args), () => {
    assert.equal(runCli(args).status, 0);
  });
}

test('CLI normalize handles a quoted expression', () => {
  const result = runCli(['normalize', '0 0 * * 7']);
  assert.equal(result.status, 0);
  assert.equal(result.stdout.trim(), '0 0 * * 0');
});

test('CLI normalize joins unquoted cron fields', () => {
  const result = runCli(['normalize', '0', '0', '*', '*', '7']);
  assert.equal(result.status, 0);
  assert.equal(result.stdout.trim(), '0 0 * * 0');
});

test('CLI normalize macro expansion', () => {
  assert.equal(runCli(['normalize', '@daily']).stdout.trim(), '0 0 * * *');
});

test('CLI normalize JSON output', () => {
  const result = runCli(['normalize', '@hourly', '--json']);
  assert.equal(result.status, 0);
  assert.deepEqual(JSON.parse(result.stdout), { normalized: '0 * * * *' });
});

test('CLI normalize stdin removes one terminal LF', () => {
  const result = runCli(['normalize'], '0 0 * * *\n');
  assert.equal(result.status, 0);
  assert.equal(result.stdout.trim(), '0 0 * * *');
});

test('CLI normalize stdin removes one terminal CRLF', () => {
  const result = runCli(['normalize'], '0 0 * * *\r\n');
  assert.equal(result.status, 0);
  assert.equal(result.stdout.trim(), '0 0 * * *');
});

test('CLI normalize stdin preserves trailing space before newline as hostile input', () => {
  const result = runCli(['normalize'], '0 0 * * * \n');
  assert.equal(result.status, 1);
  assert.equal(result.stderr.includes('CRONCAGE_WHITESPACE'), true);
});

test('CLI normalize stdin preserves a second newline as hostile input', () => {
  const result = runCli(['normalize'], '0 0 * * *\n\n');
  assert.equal(result.status, 1);
});

test('CLI stdin byte cap is enforced', () => {
  const result = runCli(['normalize'], '0'.repeat(4097));
  assert.equal(result.status, 2);
  assert.equal(result.stderr.includes('4096'), true);
});

test('CLI missing expression is a usage error', () => {
  const result = runCli(['normalize']);
  assert.equal(result.status, 2);
});

test('CLI audit safe expression exits zero', () => {
  const result = runCli(['audit', '0 0 * * *', '--from', '2027-01-01T00:00:00Z']);
  assert.equal(result.status, 0);
  assert.equal(result.stdout.includes('safe yes'), true);
});

test('CLI audit runaway expression exits one', () => {
  const result = runCli(['audit', '* * * * *', '--from', '2027-01-01T00:00:00Z']);
  assert.equal(result.status, 1);
  assert.equal(result.stdout.includes('safe no'), true);
});

test('CLI audit invalid syntax exits one', () => {
  const result = runCli(['audit', 'bad input']);
  assert.equal(result.status, 1);
  assert.equal(result.stdout.includes('safe no'), true);
});

test('CLI audit JSON output has stable report fields', () => {
  const result = runCli(['audit', '0 0 * * *', '--from', '2027-01-01T00:00:00Z', '--json']);
  assert.equal(result.status, 0);
  const report = JSON.parse(result.stdout);
  assert.equal(report.tool, 'croncage');
  assert.equal(report.safe, true);
  assert.equal(report.expression, '0 0 * * *');
  assert.equal(Array.isArray(report.findings), true);
});

test('CLI audit honors policy preset', () => {
  const result = runCli(['audit', '*/10 * * * *', '--policy', 'saas', '--from', '2027-01-01T00:00:00Z']);
  assert.equal(result.status, 1);
});

test('CLI next emits deterministic ISO lines', () => {
  const result = runCli(['next', '0 0 * * *', '--count', '2', '--from', '2026-12-31T23:59:59Z']);
  assert.equal(result.status, 0);
  assert.deepEqual(result.stdout.trim().split('\n'), [
    '2027-01-01T00:00:00.000Z',
    '2027-01-02T00:00:00.000Z'
  ]);
});

test('CLI next JSON output', () => {
  const result = runCli(['next', '*/15 * * * *', '--count', '1', '--from', '2027-01-01T00:00:00Z', '--json']);
  assert.equal(result.status, 0);
  assert.deepEqual(JSON.parse(result.stdout), ['2027-01-01T00:15:00.000Z']);
});

test('CLI next impossible expression exits one', () => {
  const result = runCli(['next', '0 0 31 2 *', '--count', '1', '--from', '2027-01-01T00:00:00Z']);
  assert.equal(result.status, 1);
});

test('CLI next invalid count exits one', () => {
  const result = runCli(['next', '0 0 * * *', '--count', '99999', '--from', '2027-01-01T00:00:00Z']);
  assert.equal(result.status, 1);
});

test('CLI jitter is deterministic', () => {
  const args = ['jitter', '0 0 * * *', '--seed', 'tenant-a'];
  assert.equal(runCli(args).stdout, runCli(args).stdout);
});

test('CLI jitter output parses as cron', () => {
  const result = runCli(['jitter', '0 0 * * *', '--seed', 'tenant-a']);
  assert.equal(result.status, 0);
  assert.notEqual(result.stdout.trim().split(' ')[0], '0');
});

test('CLI jitter JSON output', () => {
  const result = runCli(['jitter', '0 0 * * *', '--seed', 'tenant-a', '--json']);
  assert.equal(result.status, 0);
  assert.equal(typeof JSON.parse(result.stdout).jittered, 'string');
});

test('CLI unknown command exits two', () => {
  const result = runCli(['missing']);
  assert.equal(result.status, 2);
});

test('CLI unknown option exits two', () => {
  const result = runCli(['audit', '0 0 * * *', '--unknown']);
  assert.equal(result.status, 2);
});

test('CLI missing policy value exits two', () => {
  const result = runCli(['audit', '0 0 * * *', '--policy']);
  assert.equal(result.status, 2);
});

test('CLI missing count value exits two', () => {
  const result = runCli(['next', '0 0 * * *', '--count']);
  assert.equal(result.status, 2);
});

test('CLI invalid count text exits two', () => {
  const result = runCli(['next', '0 0 * * *', '--count', 'abc']);
  assert.equal(result.status, 2);
});

test('CLI invalid expression error uses typed code', () => {
  const result = runCli(['normalize', '60 * * * *']);
  assert.equal(result.status, 1);
  assert.equal(result.stderr.includes('CRONCAGE_VALUE_OUT_OF_RANGE'), true);
});

test('CLI output contains no raw ANSI escape character', () => {
  const result = runCli(['normalize', '0 0 * * *' + String.fromCharCode(27)]);
  const combined = result.stdout + result.stderr;
  assert.equal(combined.includes(String.fromCharCode(27)), false);
});

test('CLI output contains no raw bidi override', () => {
  const result = runCli(['normalize', '0 0 * * *' + '\u202E']);
  const combined = result.stdout + result.stderr;
  assert.equal(combined.includes('\u202E'), false);
});

test('CLI highFreq policy accepts six fields for next', () => {
  const result = runCli(['next', '*/10 * * * * *', '--policy', 'highFreq', '--count', '1', '--from', '2027-01-01T00:00:00Z']);
  assert.equal(result.status, 0);
  assert.equal(result.stdout.includes('2027-01-01T00:00:10.000Z'), true);
});
