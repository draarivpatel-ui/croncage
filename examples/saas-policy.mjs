import { auditCron } from '../src/index.mjs';

const expressions = [
  '0 3 * * *',
  '* * * * *',
  '0 0 31 2 *'
];

for (const expression of expressions) {
  const report = auditCron(expression, {
    policy: 'saas',
    from: '2027-01-01T00:00:00Z'
  });
  console.log(expression, report.verdict, report.summary);
}
