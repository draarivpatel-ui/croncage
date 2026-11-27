#!/usr/bin/env node
import {
  CRONCAGE_VERSION,
  CronCageError,
  auditCron,
  estimateFrequency,
  nextRuns,
  normalizeCron,
  neutralizeTerminal,
  suggestJitteredCron
} from '../src/index.mjs';

const MAX_STDIN_BYTES = 4096;

function writeLine(text) {
  process.stdout.write(neutralizeTerminal(text) + '\n');
}

function writeBlock(text) {
  for (const line of String(text).split('\n')) writeLine(line);
}

function writeError(text) {
  process.stderr.write(neutralizeTerminal(text) + '\n');
}

function usage() {
  return [
    'croncage ' + CRONCAGE_VERSION,
    'usage: croncage <audit|next|normalize|jitter> [expression] [options]',
    'commands: audit, next, normalize, jitter',
    'options: --policy <strict|saas|ci|highFreq> --count <n> --from <iso-date> --seed <tenant-seed> --json',
    'when expression is omitted, exactly one expression is read from standard input'
  ].join('\n');
}

function parseUnsigned(text, label) {
  if (!/^[0-9]+$/.test(text)) throw new Error(label + ' must be an unsigned integer');
  const value = Number(text);
  if (!Number.isSafeInteger(value)) throw new Error(label + ' is too large');
  return value;
}

function parseArguments(argv) {
  const output = {
    command: null,
    positional: [],
    policy: undefined,
    count: undefined,
    from: undefined,
    seed: undefined,
    json: false,
    help: false,
    version: false
  };
  if (argv.length === 0) {
    output.help = true;
    return output;
  }
  output.command = argv[0];
  for (let index = 1; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') output.help = true;
    else if (arg === '--version' || arg === '-v') output.version = true;
    else if (arg === '--json') output.json = true;
    else if (arg === '--policy') {
      index += 1;
      if (index >= argv.length) throw new Error('--policy requires a value');
      output.policy = argv[index];
    } else if (arg === '--count') {
      index += 1;
      if (index >= argv.length) throw new Error('--count requires a value');
      output.count = parseUnsigned(argv[index], '--count');
    } else if (arg === '--from') {
      index += 1;
      if (index >= argv.length) throw new Error('--from requires a value');
      output.from = argv[index];
    } else if (arg === '--seed') {
      index += 1;
      if (index >= argv.length) throw new Error('--seed requires a value');
      output.seed = argv[index];
    } else if (arg === '--') {
      for (index += 1; index < argv.length; index += 1) output.positional.push(argv[index]);
      break;
    } else if (arg.startsWith('--policy=')) output.policy = arg.slice('--policy='.length);
    else if (arg.startsWith('--count=')) output.count = parseUnsigned(arg.slice('--count='.length), '--count');
    else if (arg.startsWith('--from=')) output.from = arg.slice('--from='.length);
    else if (arg.startsWith('--seed=')) output.seed = arg.slice('--seed='.length);
    else if (arg.startsWith('-') && arg !== '-') throw new Error('unknown option ' + arg);
    else output.positional.push(arg);
  }
  return output;
}

async function readStdinExpression() {
  if (process.stdin.isTTY) return null;
  const chunks = [];
  let total = 0;
  for await (const chunk of process.stdin) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    total += buffer.length;
    if (total > MAX_STDIN_BYTES) throw new Error('standard input exceeds the 4096 byte cap');
    chunks.push(buffer);
  }
  if (chunks.length === 0) return null;
  let text = Buffer.concat(chunks).toString('utf8');
  if (text.endsWith('\r\n')) text = text.slice(0, -2);
  else if (text.endsWith('\n')) text = text.slice(0, -1);
  return text;
}

function optionsFrom(parsed) {
  const options = {};
  if (parsed.policy !== undefined) options.policy = parsed.policy;
  if (parsed.from !== undefined) options.from = parsed.from;
  return options;
}

async function main() {
  let parsed;
  try {
    parsed = parseArguments(process.argv.slice(2));
  } catch (error) {
    writeError(error.message);
    writeBlock(usage());
    return 2;
  }
  if (parsed.version || parsed.command === '--version' || parsed.command === '-v') {
    writeLine('croncage ' + CRONCAGE_VERSION);
    return 0;
  }
  if (parsed.help || parsed.command === '--help' || parsed.command === '-h' || parsed.command === 'help') {
    writeBlock(usage());
    return 0;
  }
  if (!['audit', 'next', 'normalize', 'jitter'].includes(parsed.command)) {
    writeError('unknown command ' + String(parsed.command));
    writeBlock(usage());
    return 2;
  }

  let expression = parsed.positional.join(' ');
  if (expression.length === 0) {
    try {
      expression = await readStdinExpression();
    } catch (error) {
      writeError(error.message);
      return 2;
    }
  }
  if (typeof expression !== 'string' || expression.length === 0) {
    writeError('missing cron expression');
    return 2;
  }

  const options = optionsFrom(parsed);
  try {
    if (parsed.command === 'audit') {
      const report = auditCron(expression, options);
      if (parsed.json) writeLine(JSON.stringify(report));
      else {
        writeLine('safe ' + (report.safe ? 'yes' : 'no'));
        writeLine('verdict ' + report.verdict);
        if (report.expression !== null) writeLine('normalized ' + report.expression);
        for (const finding of report.findings) writeLine(finding.severity + ' ' + finding.code + ' ' + finding.message);
      }
      return report.safe ? 0 : 1;
    }
    if (parsed.command === 'next') {
      const count = parsed.count === undefined ? 5 : parsed.count;
      const runs = nextRuns(expression, count, parsed.from, { policy: options.policy });
      if (parsed.json) writeLine(JSON.stringify(runs));
      else for (const run of runs) writeLine(run);
      return runs.length > 0 || count === 0 ? 0 : 1;
    }
    if (parsed.command === 'normalize') {
      const normalized = normalizeCron(expression, options);
      if (parsed.json) writeLine(JSON.stringify({ normalized }));
      else writeLine(normalized);
      return 0;
    }
    const jittered = suggestJitteredCron(expression, parsed.seed, options);
    if (parsed.json) writeLine(JSON.stringify({ jittered }));
    else writeLine(jittered);
    return 0;
  } catch (error) {
    if (error instanceof CronCageError) writeError(error.code + ' ' + error.reason);
    else writeError(error && error.message ? error.message : 'croncage operation failed');
    return 1;
  }
}

main().then((code) => {
  process.exitCode = code;
}).catch((error) => {
  writeError(error && error.message ? error.message : 'croncage failed');
  process.exitCode = 2;
});
