// `bun run test:perf` [-- --update-baseline] [-- -g <route>]. Playwright rejects unknown flags, so the
// baseline switch is passed on as an environment variable.
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const update = args.includes('--update-baseline');
const result = spawnSync(
  'bunx',
  [
    'playwright',
    'test',
    '-c',
    'playwright.perf.config.ts',
    '--trace',
    'off',
    ...args.filter((a) => a !== '--update-baseline')
  ],
  { stdio: 'inherit', env: { ...process.env, ...(update ? { PERF_UPDATE_BASELINE: '1' } : {}) } }
);
// The repo's format check covers JSON, so format what an update just wrote.
if (update && result.status === 0)
  spawnSync('bunx', ['oxfmt', '--write', 'tests/perf/baseline.json'], { stdio: 'inherit' });
process.exit(result.status ?? 1);
