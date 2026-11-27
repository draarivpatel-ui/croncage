import croncage, {
  CronCageError,
  auditCron,
  createCronPolicy,
  estimateFrequency,
  getPolicy,
  isSafeCron,
  nextRuns,
  normalizeCron,
  parseCron,
  suggestJitteredCron,
  validateCron
} from '../types/index.js';

const parsed = parseCron('0 0 * * 7');
const normalizedText: string = parsed.normalized;
const minuteValues: readonly number[] = parsed.fields === null ? [] : parsed.fields.minute.values;
void normalizedText;
void minuteValues;

const normalized: string = normalizeCron('@daily');
const validated: string = validateCron('0 0 * * *', { from: '2027-01-01T00:00:00Z' });
void normalized;
void validated;

const report = auditCron('0 0 * * *', { policy: 'saas', from: '2027-01-01T00:00:00Z' });
const safeFlag: boolean = report.safe;
const firstCode: string | undefined = report.findings[0]?.code;
void safeFlag;
void firstCode;

const frequency = estimateFrequency('*/15 * * * *');
const minimum: number | null = frequency.minIntervalSeconds;
void minimum;

const runs = nextRuns('0 0 * * *', 2, '2027-01-01T00:00:00Z');
const firstRun: string | undefined = runs[0];
void firstRun;

const jittered: string = suggestJitteredCron('0 0 * * *', 'tenant');
const policy = createCronPolicy({ minIntervalSeconds: 900 }, 'saas');
const strict = getPolicy('strict');
const answer: boolean = isSafeCron('0 0 * * *', { policy });
void jittered;
void strict;
void answer;

if (report.findings.length > 0) {
  const error = new CronCageError('CRONCAGE_POLICY_DENIED', 'example');
  const code: string = error.code;
  void code;
}

void croncage.CRONCAGE_VERSION;

// @ts-expect-error unknown policy options are rejected by the strict declaration types
createCronPolicy({ noSuchOption: true });

// @ts-expect-error boolean policy fields do not accept strings
createCronPolicy({ allowSeconds: 'yes' });

// @ts-expect-error count must be numeric
nextRuns('0 0 * * *', '2');
