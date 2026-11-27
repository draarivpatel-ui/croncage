import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const cliPath = path.join(root, 'bin', 'croncage.mjs');

export function cronErrorCode(callback) {
  try {
    callback();
  } catch (error) {
    if (error && typeof error.code === 'string') return error.code;
    throw error;
  }
  return null;
}

export function assertCronError(code, callback) {
  assert.equal(cronErrorCode(callback), code);
}

export function runCli(args, input = '') {
  return spawnSync(process.execPath, [cliPath, ...args], {
    cwd: root,
    input,
    encoding: 'utf8',
    timeout: 10000
  });
}

export function repoFiles() {
  const output = [];
  function walk(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue;
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) output.push(full);
    }
  }
  walk(root);
  return output.sort();
}
