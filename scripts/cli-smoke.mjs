import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(root, 'bin', 'croncage.mjs');

function run(args, input = '') {
  return spawnSync(process.execPath, [cli, ...args], { cwd: root, input, encoding: 'utf8', timeout: 10000 });
}

assert.equal(run(['--version']).stdout.trim(), 'croncage 1.0.0');
assert.equal(run(['normalize', '@daily']).stdout.trim(), '0 0 * * *');
assert.equal(run(['normalize', '0 0 * * 7']).stdout.trim(), '0 0 * * 0');
assert.equal(run(['audit', '0 0 * * *', '--from', '2027-01-01T00:00:00Z']).status, 0);
assert.equal(run(['audit', '* * * * *', '--from', '2027-01-01T00:00:00Z']).status, 1);
assert.equal(JSON.parse(run(['next', '0 0 * * *', '--count', '2', '--from', '2026-12-31T23:59:59Z', '--json']).stdout)[0], '2027-01-01T00:00:00.000Z');
assert.equal(run(['jitter', '0 0 * * *', '--seed', 'tenant-a']).status, 0);
assert.equal(run(['normalize'], '0 0 * * *\n').status, 0);
assert.equal(run(['normalize'], '0 0 * * * \n').status, 1);
process.stdout.write('croncage CLI smoke passed\n');
