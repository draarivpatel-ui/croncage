# croncage

`croncage` is a zero-dependency cron expression security firewall, frequency limiter, and deterministic next-run validator for Node.js. It is designed for multi-tenant SaaS schedulers, webhook-driven recurring jobs, AI agent task schedulers, CI automation, and other systems that accept cron syntax across a trust boundary.

The library validates more than syntax. It rejects crontab command and environment injection, separates Vixie and Quartz dialects, enforces minimum intervals and hourly or daily run caps, detects impossible dates without unbounded search, flags top-of-hour herd alignment, and computes deterministic future fire times.

## Properties

- Zero runtime dependencies
- Node.js 18 or newer
- Native ESM and generated CommonJS with matching behavior
- Complete TypeScript declarations
- Linear hand-written parser with no backtracking expression parser
- Strict UTF-8 byte input budgets for expression length and field length, plus list size, next-run count, and findings budgets
- Deeply frozen policies, parsed expressions, frequency results, and audit reports
- Prototype-pollution-safe option handling with own-key validation
- Gregorian-calendar exact frequency analysis over a full 400-year cycle
- Bounded impossible-date detection with no infinite loops
- Terminal-safe CLI output

## Install

```sh
npm install croncage
```

## Quick start

```js
import {
  auditCron,
  isSafeCron,
  nextRuns,
  normalizeCron,
  suggestJitteredCron
} from 'croncage';

console.log(normalizeCron('0 0 * * 7'));
// 0 0 * * 0

console.log(isSafeCron('*/30 * * * *', { policy: 'saas' }));
// false because the SaaS floor is one run per 900 seconds

console.log(nextRuns('*/15 9-17 * * MON-FRI', 3, '2027-01-04T09:00:00Z'));
// [
//   '2027-01-04T09:15:00.000Z',
//   '2027-01-04T09:30:00.000Z',
//   '2027-01-04T09:45:00.000Z'
// ]

console.log(suggestJitteredCron('0 0 * * *', 'tenant-123'));
// a deterministic minute outside minute zero

const report = auditCron('0 0 * * *', {
  policy: 'saas',
  from: '2027-01-01T00:00:00Z'
});
console.log(report.verdict, report.findings);
```

CommonJS is supported.

```js
const { auditCron } = require('croncage');
```

## API

### `parseCron(expression, options)`

Parses and returns a deeply frozen structured representation. Five fields are interpreted as minute, hour, day of month, month, and day of week. Six fields are interpreted as second, minute, hour, day of month, month, and day of week, and are accepted only when seconds are enabled.

Supported syntax includes wildcards, numbers, ranges, steps, lists, `JAN` through `DEC`, `SUN` through `SAT`, and the standard macros `@yearly`, `@annually`, `@monthly`, `@weekly`, `@daily`, `@midnight`, and `@hourly`. In Vixie expressions both `0` and `7` mean Sunday. The optional Quartz forms `?`, `L`, `W`, and `#` are rejected unless Quartz is explicitly enabled. When a Quartz marker is present, numeric day-of-week values use Quartz numbering with Sunday as `1` and Saturday as `7`; weekday names remain unambiguous. The Quartz support is a strict five-field or six-field subset and does not add a year field.

`parseCron` throws `CronCageError` for invalid input. The error carries a stable `code` plus optional `field`, `offset`, and `detail` properties.

### `normalizeCron(expression, options)`

Returns the canonical expression. Macros are expanded, names become numbers, weekday `7` becomes weekday `0`, whitespace is canonicalized, and numeric leading zeroes are removed.

### `auditCron(expression, options)`

Returns a deeply frozen report rather than throwing for expression syntax failures. A report contains `valid`, `safe`, `verdict`, `findings`, `summary`, `frequency`, `nextRun`, and the effective public policy shape.

Findings with critical or high severity make the report unsafe. Medium, low, and info findings are advisory. Reaching the finding cap adds a critical `CRONCAGE_FINDINGS_CAP` finding, so a capped audit always fails closed. Setting `maxFindings` to zero is therefore a valid fail-closed configuration rather than an unlimited setting.

### `isSafeCron(expression, options)`

Returns the boolean `safe` property from the audit report.

### `validateCron(expression, options)`

Returns the normalized expression when it is valid and safe. It throws `CronCageError` when parsing or policy enforcement fails.

### `estimateFrequency(expression, options)`

Returns exact calendar frequency data under UTC-style schedule semantics:

- `minIntervalSeconds`
- `maxRunsPerHour` as a rolling 3600-second maximum
- `maxRunsPerDay`
- `timesPerDay`
- `activeDateMinGapDays`
- `activeDaysPer400Years`
- `possible`

Impossible expressions return zero run rates and `minIntervalSeconds: null`. Daylight saving transitions can alter local wall-clock behavior in a named IANA time zone, so `auditCron` emits a DST advisory when the configured zone and fire hours create that hazard.

### `nextRuns(expression, count, fromDate, options)`

Returns up to `count` ISO 8601 UTC timestamps strictly after `fromDate`. The complete result window is bounded once from `fromDate` by `horizonYears`, so the horizon does not reset after each returned fire time. If no fire time exists in the horizon, the returned array is shorter than requested or empty. It never loops forever on expressions such as `0 0 31 2 *`.

UTC is the default zone. A valid IANA zone can be configured with `timezone`. In a zoned schedule, cron fields are interpreted as local wall-clock fields and the result is still returned as a UTC ISO timestamp. Nonexistent local times are skipped. For ambiguous repeated local times, the first UTC occurrence is selected and the DST advisory should be treated as an operational warning.

### `suggestJitteredCron(expression, seed, options)`

Returns a deterministic jittered expression for schedules pinned at minute zero. The minute is selected from a stable FNV-1a hash of the normalized expression and tenant seed. The original expression is returned unchanged when its minute field is not exactly zero. Use a unique tenant or job seed so tenants do not all move to the same minute.

### `createCronPolicy(overrides, base)` and `getPolicy(name)`

Creates or retrieves deeply frozen policy objects. Unknown keys, inherited keys, invalid types, invalid numeric ranges, and invalid time zone names are rejected.

## Policy presets

| Preset | Seconds | Minimum interval | Hour cap | Day cap | Purpose |
| --- | --- | --- | --- | --- | --- |
| `strict` | no | 300 seconds | 12 | 288 | Default multi-tenant baseline |
| `saas` | no | 900 seconds | 4 | 96 | Customer-controlled SaaS schedules |
| `ci` | no | 3600 seconds | 1 | 24 | CI and automation schedules |
| `highFreq` | yes | 10 seconds | 360 | 8640 | Explicitly trusted high-frequency workers |

All presets disable `@reboot`, Quartz modifiers, impossible dates, and wraparound ranges unless a custom policy explicitly enables them.

## Injection and dialect defenses

The parser rejects input containing newline or carriage return characters, percent signs, shell separators or redirection characters, command substitution characters, backslashes, crontab environment assignment syntax, control characters, bidirectional controls, Unicode whitespace, unpaired surrogates, leading or trailing whitespace, and trailing crontab command text.

This package parses only the schedule fields. It never accepts or executes a crontab command. A full crontab line is therefore rejected rather than partially interpreted.

When both day-of-month and day-of-week are restricted, Vixie cron uses union semantics. `croncage` implements that behavior and emits `CRONCAGE_DOM_DOW_UNION` because it commonly broadens a schedule beyond the author's intent.

## CLI

```sh
croncage audit '0 0 * * *' --policy saas --json
croncage next '*/15 9-17 * * MON-FRI' --count 5 --from 2027-01-04T09:00:00Z
croncage normalize '0 0 * * 7'
croncage jitter '0 0 * * *' --seed tenant-123
```

When the expression argument is omitted, one expression is read from standard input up to a 4096-byte cap. At most one terminal line ending is removed. Other whitespace is preserved so hostile leading or trailing whitespace is not hidden.

The CLI emits terminal-neutralized output. Control characters, bidirectional formatting characters, and Unicode line separators are not passed through to the terminal.

Exit status is zero for a safe audit or successful read-only operation. Unsafe or invalid expressions exit nonzero. Usage errors exit with status two.

## Security model

`croncage` reduces cron-based CWE-400 resource exhaustion and crontab CWE-78 or CWE-93 injection risk. It does not execute jobs, isolate workers, enforce CPU or memory limits, or replace authentication and authorization. Run it before persisting or enqueueing a tenant-controlled schedule, then enforce ordinary worker sandboxing and operational quotas as separate layers.

## Development

```sh
npm test
node scripts/build-cjs.mjs --check
node scripts/check-types.mjs
node scripts/cli-smoke.mjs
npm pack --dry-run
```

The test suite is deterministic and uses only `node:test` and the standard library.
