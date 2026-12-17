// SPEC-7-10 section 5: `bun run cost:report --month YYYY-MM [--format csv|md|both]`. Prints the per-client
// cost table (costs, never prices) for one month. Unknown cells print as "unknown", never 0. It reads
// through the system role and is audited. Against production it is a read of live data: run it there only
// after Abdullah's named yes (SPEC-7-10 section 17).
import { getWorkerDb } from '../src/server/db/client';
import { costCsv, costMarkdown, costReportAsSystem } from '../src/server/platform/cost';

const args = process.argv.slice(2);
const valueAfter = (flag: string) => {
  const i = args.indexOf(flag);
  if (i < 0) return undefined;
  const v = args[i + 1];
  if (!v || v.startsWith('--')) throw new Error(`${flag} needs a value`);
  return v;
};
const format = valueAfter('--format') ?? 'both';
if (!['csv', 'md', 'both'].includes(format)) {
  console.error('--format must be csv, md or both');
  process.exit(2);
}
try {
  const report = await costReportAsSystem(valueAfter('--month'), { db: getWorkerDb() });
  if (format !== 'md') process.stdout.write(costCsv(report.rows));
  if (format === 'both') process.stdout.write('\n');
  if (format !== 'csv') process.stdout.write(costMarkdown(report.month, report.rows));
  process.exit(0);
} catch (e) {
  console.error(`Cost report failed: ${(e as Error).message}`);
  process.exit(1);
}
