import { auditCron, createCronPolicy, suggestJitteredCron } from '../src/index.mjs';

const policy = createCronPolicy({
  name: 'tenant-example',
  minIntervalSeconds: 900,
  maxRunsPerHour: 4,
  maxRunsPerDay: 96,
  timezone: 'UTC'
}, 'saas');

const expression = '0 0 * * *';
console.log('suggested', suggestJitteredCron(expression, 'tenant-123', policy));
console.log('audit', auditCron(expression, { policy, from: '2027-01-01T00:00:00Z' }).summary);
