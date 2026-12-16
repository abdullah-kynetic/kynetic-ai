import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const scripts = ['twilio', 'voice', 'resend', 'calcom'];
const run = (name: string, env: Record<string, string>) =>
  spawnSync('bun', [`scripts/smoke/${name}.ts`], {
    env: { PATH: process.env.PATH ?? '', ...env } as unknown as NodeJS.ProcessEnv,
    encoding: 'utf8',
    timeout: 15000
  });

describe('P0-10 provider smoke harness', () => {
  for (const name of scripts) {
    it(`${name} refuses in CI even with a yes`, () => {
      const r = run(name, { CI: 'true', SMOKE_YES: 'Abdullah 2026-12-20' });
      expect(r.status).toBe(2);
      expect(r.stderr).toContain('refuses to run in CI');
    });
    it(`${name} refuses without a named yes and calls nothing`, () => {
      const r = run(name, {});
      expect(r.status).toBe(2);
      expect(r.stderr).toContain('SMOKE_YES');
    });
    it(`${name} refuses without credentials`, () => {
      const r = run(name, { SMOKE_YES: 'Abdullah 2026-12-20' });
      expect(r.status).toBe(2);
      expect(r.stderr).toContain('Missing');
    });
  }
});
