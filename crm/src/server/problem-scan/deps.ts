import { getEnv } from '../env';
import { passiveCert, passiveGet } from './passive';
import type { ScanDeps } from './run';

/** The real collectors' dependencies, read from the environment. Keys and settings are never logged. */
export function scanDepsFromEnv(): ScanDeps {
  const env = getEnv();
  return {
    fetcher: passiveGet,
    certFetcher: passiveCert,
    pageSpeedKey: env.GOOGLE_PAGESPEED_API_KEY,
    unlighthouse: {
      enabled: env.PROBLEM_SCAN_UNLIGHTHOUSE_ENABLED,
      maxPages: env.PROBLEM_SCAN_UNLIGHTHOUSE_MAX_PAGES,
      chromePath: env.PROBLEM_SCAN_CHROME_PATH
    }
  };
}
