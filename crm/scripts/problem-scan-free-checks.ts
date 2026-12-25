// Runs the free site checks of the problem scan against real public sites and writes the results as JSON.
// Reads only public pages with GET. No database, no flag, nothing is sent. Secrets are read from the
// environment and never written to the output.
//
//   GOOGLE_PAGESPEED_API_KEY=... bun scripts/problem-scan-free-checks.ts <out.json> <site> [<site> ...]
//   Set PROBLEM_SCAN_SKIP_CERT=true on a machine whose network re-signs TLS (some proxies and sandboxes do),
//   so the certificate is reported as not checked instead of showing the proxy's certificate.
//   Add PROBLEM_SCAN_UNLIGHTHOUSE_ENABLED=true (needs Chrome and npx) to include the whole-site scan.
import { writeFileSync } from 'node:fs';
import { buildChecks } from '../src/server/problem-scan/card';
import { collectPageSpeed } from '../src/server/problem-scan/pagespeed';
import { passiveCert, passiveGet } from '../src/server/problem-scan/passive';
import { collectSiteHealth } from '../src/server/problem-scan/sitehealth';
import { collectTech } from '../src/server/problem-scan/tech';
import { collectUnlighthouse } from '../src/server/problem-scan/unlighthouse';
import { detect } from '../src/server/problem-scan/detector';
import type { Signals } from '../src/server/problem-scan/types';

const [out, ...sites] = process.argv.slice(2);
if (!out || !sites.length) {
  console.error('usage: bun scripts/problem-scan-free-checks.ts <out.json> <site> [<site> ...]');
  process.exit(2);
}
const key = process.env.GOOGLE_PAGESPEED_API_KEY;
const ulOn = process.env.PROBLEM_SCAN_UNLIGHTHOUSE_ENABLED === 'true';
const results: unknown[] = [];
for (const website of sites) {
  const now = new Date();
  const health = await collectSiteHealth(
    { website },
    passiveGet,
    process.env.PROBLEM_SCAN_SKIP_CERT === 'true' ? undefined : passiveCert,
    now
  );
  const signals: Signals = {
    pagespeed: await collectPageSpeed({ website }, passiveGet, key, now),
    sitehealth: health.result,
    tech: collectTech({ website }, health.page, now),
    unlighthouse: await collectUnlighthouse(
      { website },
      {
        enabled: ulOn,
        maxPages: Number(process.env.PROBLEM_SCAN_UNLIGHTHOUSE_MAX_PAGES ?? 10),
        chromePath: process.env.PROBLEM_SCAN_CHROME_PATH
      },
      now
    )
  };
  results.push({
    website,
    ranAt: now.toISOString(),
    p8: detect(signals).P8,
    checks: buildChecks(signals),
    signals
  });
}
writeFileSync(out, `${JSON.stringify(results, null, 2)}\n`);
console.log(`wrote ${out} (${results.length} site(s))`);
