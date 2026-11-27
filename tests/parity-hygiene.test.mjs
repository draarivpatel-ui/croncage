import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as esm from '../src/index.mjs';
import { repoFiles, root } from './helpers.mjs';

const require = createRequire(import.meta.url);
const cjs = require('../cjs/index.cjs');

const publicNames = [
  'CRONCAGE_VERSION',
  'auditCron',
  'isSafeCron',
  'validateCron',
  'CODE',
  'CRONCAGE_ERROR_CODES',
  'CRONCAGE_SEVERITY',
  'CronCageError',
  'suggestJitteredCron',
  'normalizeCron',
  'parseCron',
  'CRONCAGE_POLICIES',
  'createCronPolicy',
  'getPolicy',
  'estimateFrequency',
  'nextRuns',
  'neutralizeTerminal'
];

test('ESM exposes every expected public named export', () => {
  for (const name of publicNames) assert.equal(typeof esm[name] !== 'undefined', true, name);
});

test('CJS exposes every expected public named export', () => {
  for (const name of publicNames) assert.equal(typeof cjs[name] !== 'undefined', true, name);
});

test('ESM default export contains the public API', () => {
  for (const name of publicNames) assert.equal(typeof esm.default[name] !== 'undefined', true, name);
});

test('CJS default compatibility object contains the public API', () => {
  for (const name of publicNames) assert.equal(typeof cjs.default[name] !== 'undefined', true, name);
});

const parityExpressions = [
  '0 0 * * *',
  '*/15 9-17 * * MON-FRI',
  '0 0 29 2 *',
  '0 0 15 * 1',
  '0 0 * JAN SUN'
];
for (const expression of parityExpressions) {
  test('normalization parity for ' + expression, () => {
    assert.equal(cjs.normalizeCron(expression), esm.normalizeCron(expression));
  });
  test('frequency parity for ' + expression, () => {
    assert.deepEqual(JSON.parse(JSON.stringify(cjs.estimateFrequency(expression))), JSON.parse(JSON.stringify(esm.estimateFrequency(expression))));
  });
  test('next-run parity for ' + expression, () => {
    assert.deepEqual(cjs.nextRuns(expression, 3, '2027-01-01T00:00:00Z'), esm.nextRuns(expression, 3, '2027-01-01T00:00:00Z'));
  });
}

test('audit parity for a policy-denied expression', () => {
  const left = JSON.parse(JSON.stringify(cjs.auditCron('* * * * *', { from: '2027-01-01T00:00:00Z' })));
  const right = JSON.parse(JSON.stringify(esm.auditCron('* * * * *', { from: '2027-01-01T00:00:00Z' })));
  assert.deepEqual(left, right);
});

test('jitter parity across module formats', () => {
  assert.equal(cjs.suggestJitteredCron('0 0 * * *', 'tenant'), esm.suggestJitteredCron('0 0 * * *', 'tenant'));
});

test('typed error parity across module formats', () => {
  let esmCode = null;
  let cjsCode = null;
  try { esm.parseCron('60 * * * *'); } catch (error) { esmCode = error.code; }
  try { cjs.parseCron('60 * * * *'); } catch (error) { cjsCode = error.code; }
  assert.equal(esmCode, cjsCode);
  assert.equal(esmCode, 'CRONCAGE_VALUE_OUT_OF_RANGE');
});

test('package metadata keeps zero runtime and development dependencies', () => {
  const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.deepEqual(packageJson.dependencies, {});
  assert.deepEqual(packageJson.devDependencies, {});
});

test('package metadata exposes ESM CJS types and CLI entry points', () => {
  const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(packageJson.type, 'module');
  assert.equal(packageJson.main, './cjs/index.cjs');
  assert.equal(packageJson.module, './src/index.mjs');
  assert.equal(packageJson.types, './types/index.d.ts');
  assert.equal(packageJson.exports['.'].import, './src/index.mjs');
  assert.equal(packageJson.exports['.'].require, './cjs/index.cjs');
  assert.equal(packageJson.bin.croncage, 'bin/croncage.mjs');
});

test('package metadata requires Node.js 18 or newer', () => {
  const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(packageJson.engines.node, '>=18.0.0');
});

test('package files list includes runtime documentation and examples', () => {
  const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  for (const entry of ['bin', 'src', 'cjs', 'types', 'examples', 'README.md', 'SECURITY.md', 'CONTRIBUTING.md', 'CHANGELOG.md', 'LICENSE']) {
    assert.equal(packageJson.files.includes(entry), true, entry);
  }
});

for (const file of ['README.md', 'SECURITY.md', 'CONTRIBUTING.md', 'CODE_OF_CONDUCT.md', 'CHANGELOG.md', 'LICENSE', '.github/workflows/ci.yml']) {
  test('required repository file exists ' + file, () => {
    assert.equal(fs.existsSync(path.join(root, file)), true);
  });
}

test('CI uses the eight-job operating system and Node matrix', () => {
  const ci = fs.readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8');
  assert.equal(ci.includes('os: [ubuntu-24.04, windows-latest]'), true);
  assert.equal(ci.includes('node: [18, 20, 22, 24]'), true);
});

test('TypeScript declarations do not use the any type', () => {
  const declaration = fs.readFileSync(path.join(root, 'types/index.d.ts'), 'utf8');
  assert.equal(/(:\s*any\b|\bas\s+any\b|<\s*any\b|\bany\s*\[\])/u.test(declaration), false);
});

test('TypeScript declarations cover the main public functions', () => {
  const declaration = fs.readFileSync(path.join(root, 'types/index.d.ts'), 'utf8');
  for (const name of ['parseCron', 'normalizeCron', 'auditCron', 'isSafeCron', 'validateCron', 'estimateFrequency', 'nextRuns', 'suggestJitteredCron']) {
    assert.equal(declaration.includes('function ' + name + '('), true, name);
  }
});

test('README documents the security model and API', () => {
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  for (const text of ['parseCron', 'auditCron', 'estimateFrequency', 'nextRuns', 'suggestJitteredCron', 'strict', 'saas', 'highFreq', 'CWE-400', 'CWE-78']) {
    assert.equal(readme.includes(text), true, text);
  }
});

for (const example of ['saas-policy.mjs', 'next-runs.mjs', 'custom-policy.mjs']) {
  test('example runs successfully ' + example, () => {
    const result = spawnSync(process.execPath, [path.join(root, 'examples', example)], { cwd: root, encoding: 'utf8', timeout: 10000 });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.length > 0, true);
  });
}

test('repository files contain no em dash or en dash characters', () => {
  const forbidden = [String.fromCodePoint(0x2014), String.fromCodePoint(0x2013)];
  const offenders = [];
  for (const file of repoFiles()) {
    const text = fs.readFileSync(file, 'utf8');
    if (forbidden.some((character) => text.includes(character))) offenders.push(path.relative(root, file));
  }
  assert.deepEqual(offenders, []);
});

test('repository files contain no local user filesystem paths', () => {
  const marker = '/' + 'Users' + '/';
  const offenders = [];
  for (const file of repoFiles()) {
    const text = fs.readFileSync(file, 'utf8');
    if (text.includes(marker)) offenders.push(path.relative(root, file));
  }
  assert.deepEqual(offenders, []);
});

test('repository files contain no mailbox-looking strings', () => {
  const mailbox = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/u;
  const offenders = [];
  for (const file of repoFiles()) {
    const text = fs.readFileSync(file, 'utf8');
    if (mailbox.test(text)) offenders.push(path.relative(root, file));
  }
  assert.deepEqual(offenders, []);
});

test('repository files contain no co-author trailer', () => {
  const marker = 'Co-Authored-By' + ':';
  const offenders = [];
  for (const file of repoFiles()) {
    if (fs.readFileSync(file, 'utf8').includes(marker)) offenders.push(path.relative(root, file));
  }
  assert.deepEqual(offenders, []);
});

test('generated CommonJS build carries the generated-file notice', () => {
  const text = fs.readFileSync(path.join(root, 'cjs/index.cjs'), 'utf8');
  assert.equal(text.includes('Generated by scripts/build-cjs.mjs'), true);
});

test('CLI file uses a node shebang and no dependencies', () => {
  const text = fs.readFileSync(path.join(root, 'bin/croncage.mjs'), 'utf8');
  assert.equal(text.startsWith('#!/usr/bin/env node'), true);
  assert.equal(text.includes('node_modules'), false);
});
