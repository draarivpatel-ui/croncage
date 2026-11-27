import { nextRuns } from '../src/index.mjs';

const runs = nextRuns('*/15 9-17 * * MON-FRI', 5, '2027-01-04T09:00:00Z');
for (const run of runs) console.log(run);
