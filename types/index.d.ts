export type CronPolicyName = 'strict' | 'saas' | 'ci' | 'highFreq';
export type CronSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info';
export type CronVerdict = 'pass' | 'warn' | 'fail';
export type CronDialect = 'vixie' | 'quartz';
export type CronFieldKind =
  | 'all'
  | 'values'
  | 'unspecified'
  | 'lastDayOfMonth'
  | 'nearestWeekday'
  | 'lastWeekdayOfMonth'
  | 'lastWeekdayOfWeek'
  | 'nthWeekdayOfMonth';

export interface CronPolicy {
  name: string;
  allowSeconds: boolean;
  allowMacros: boolean;
  allowReboot: boolean;
  allowQuartz: boolean;
  allowWraparoundRanges: boolean;
  allowImpossibleDates: boolean;
  minIntervalSeconds: number;
  maxRunsPerHour: number;
  maxRunsPerDay: number;
  horizonYears: number;
  maxExpressionLength: number;
  maxFieldLength: number;
  maxListItems: number;
  maxNextRuns: number;
  maxFindings: number;
  timezone: string;
  thunderingHerdAdvisory: boolean;
}

export interface CronPolicyOverrides {
  name?: string;
  allowSeconds?: boolean;
  allowMacros?: boolean;
  allowReboot?: boolean;
  allowQuartz?: boolean;
  allowWraparoundRanges?: boolean;
  allowImpossibleDates?: boolean;
  minIntervalSeconds?: number;
  maxRunsPerHour?: number;
  maxRunsPerDay?: number;
  horizonYears?: number;
  maxExpressionLength?: number;
  maxFieldLength?: number;
  maxListItems?: number;
  maxNextRuns?: number;
  maxFindings?: number;
  timezone?: string;
  thunderingHerdAdvisory?: boolean;
}

export interface CronOptions extends CronPolicyOverrides {
  policy?: CronPolicyName | Readonly<CronPolicy>;
}

export interface CronAuditOptions extends CronOptions {
  from?: Date | number | string;
}

export interface CronField {
  kind: CronFieldKind;
  values: readonly number[];
  any: boolean;
  unspecified: boolean;
  canonical: string;
  quartz: string | null;
  day?: number;
  weekday?: number;
  nth?: number;
}

export interface CronFields {
  second: CronField | null;
  minute: CronField;
  hour: CronField;
  dayOfMonth: CronField;
  month: CronField;
  dayOfWeek: CronField;
}

export interface ParsedCron {
  type: 'cron' | 'reboot';
  normalized: string;
  hasSeconds: boolean;
  macro: string | null;
  fields: CronFields | null;
  dialect: CronDialect;
  quartz: Readonly<{
    used: boolean;
    modifiers: readonly string[];
  }>;
  domRestricted: boolean;
  dowRestricted: boolean;
  domDowBothRestricted: boolean;
}

export interface CronFinding {
  code: string;
  severity: CronSeverity;
  message: string;
  field?: string;
  offset?: number;
  detail?: Readonly<Record<string, unknown>>;
}

export interface CronFindingSummary {
  critical: number;
  high: number;
  medium: number;
  low: number;
  info: number;
  total: number;
}

export interface CronFrequency {
  expression: string;
  hasSeconds: boolean;
  possible: boolean;
  reboot: boolean;
  timesPerDay: number;
  minIntervalSeconds: number | null;
  maxRunsPerHour: number;
  maxRunsPerDay: number;
  activeDateMinGapDays: number | null;
  activeDaysPer400Years?: number;
  horizonYears: number;
  timezone: string;
}

export interface CronAuditReport {
  tool: 'croncage';
  version: string;
  valid: boolean;
  safe: boolean;
  verdict: CronVerdict;
  expression: string | null;
  inputLength: number | null;
  dialect?: CronDialect;
  hasSeconds?: boolean;
  macro?: string | null;
  findings: readonly CronFinding[];
  summary: CronFindingSummary;
  frequency: CronFrequency | null;
  nextRun: string | null;
  policy: Readonly<CronPolicy>;
}

export interface CronCageErrorDetails {
  detail?: unknown;
  field?: string;
  offset?: number;
  limit?: number;
  actual?: unknown;
  expected?: unknown;
  value?: unknown;
}

export class CronCageError extends Error {
  constructor(code: string, message: string, details?: CronCageErrorDetails);
  readonly name: 'CronCageError';
  readonly code: string;
  readonly reason: string;
  readonly detail?: unknown;
  readonly field?: string;
  readonly offset?: number;
  readonly limit?: number;
  readonly actual?: unknown;
  readonly expected?: unknown;
  readonly value?: unknown;
  toJSON(): Readonly<Record<string, unknown>>;
}

export const CRONCAGE_VERSION: string;
export const CRONCAGE_ERROR_CODES: Readonly<Record<string, string>>;
export const CODE: Readonly<Record<string, string>>;
export const CRONCAGE_SEVERITY: Readonly<{
  CRITICAL: 'critical';
  HIGH: 'high';
  MEDIUM: 'medium';
  LOW: 'low';
  INFO: 'info';
}>;
export const CRONCAGE_POLICIES: Readonly<Record<CronPolicyName, Readonly<CronPolicy>>>;

export function parseCron(expression: string, options?: CronOptions | CronPolicyName): Readonly<ParsedCron>;
export function normalizeCron(expression: string, options?: CronOptions | CronPolicyName): string;
export function estimateFrequency(expression: string, options?: CronOptions | CronPolicyName): Readonly<CronFrequency>;
export function nextRuns(expression: string, count: number, fromDate?: Date | number | string, options?: CronOptions | CronPolicyName): readonly string[];
export function auditCron(expression: string, options?: CronAuditOptions | CronPolicyName): Readonly<CronAuditReport>;
export function isSafeCron(expression: string, options?: CronAuditOptions | CronPolicyName): boolean;
export function validateCron(expression: string, options?: CronAuditOptions | CronPolicyName): string;
export function suggestJitteredCron(expression: string, seed?: string | number, options?: CronOptions | CronPolicyName): string;
export function createCronPolicy(overrides?: CronPolicyOverrides, base?: CronPolicyName | Readonly<CronPolicy>): Readonly<CronPolicy>;
export function getPolicy(name: CronPolicyName): Readonly<CronPolicy>;
export function neutralizeTerminal(value: unknown): string;

export interface CronCageApi {
  readonly CRONCAGE_VERSION: typeof CRONCAGE_VERSION;
  readonly auditCron: typeof auditCron;
  readonly isSafeCron: typeof isSafeCron;
  readonly validateCron: typeof validateCron;
  readonly CODE: typeof CODE;
  readonly CRONCAGE_ERROR_CODES: typeof CRONCAGE_ERROR_CODES;
  readonly CRONCAGE_SEVERITY: typeof CRONCAGE_SEVERITY;
  readonly CronCageError: typeof CronCageError;
  readonly suggestJitteredCron: typeof suggestJitteredCron;
  readonly normalizeCron: typeof normalizeCron;
  readonly parseCron: typeof parseCron;
  readonly CRONCAGE_POLICIES: typeof CRONCAGE_POLICIES;
  readonly createCronPolicy: typeof createCronPolicy;
  readonly getPolicy: typeof getPolicy;
  readonly estimateFrequency: typeof estimateFrequency;
  readonly nextRuns: typeof nextRuns;
  readonly neutralizeTerminal: typeof neutralizeTerminal;
}

declare const croncage: CronCageApi;
export default croncage;
