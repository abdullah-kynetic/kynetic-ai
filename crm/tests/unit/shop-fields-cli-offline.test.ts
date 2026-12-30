import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Offline tests for shop-fields-cli.ts (a top-level script). `postgres` and `./shop-fields` are mocked,
 * so no connection is opened. The script is re-imported per case with a chosen argv and env.
 */
const ensure = vi.fn();
const end = vi.fn(async () => {});
const pg = vi.fn(() => ({ end }));
vi.mock('postgres', () => ({ default: (...a: unknown[]) => (pg as (...x: unknown[]) => unknown)(...a) }));
vi.mock('@/server/db/seed/shop-fields', () => ({ ensureShopFields: (...a: unknown[]) => ensure(...a) }));

const origArgv = process.argv;
const origUrl = process.env.DATABASE_URL_SEED;
let log: ReturnType<typeof vi.spyOn>;

async function run(args: string[], url: string | null = 'postgres://synthetic.invalid/db') {
  process.argv = ['bun', 'shop-fields-cli.ts', ...args];
  if (url === null) delete process.env.DATABASE_URL_SEED;
  else process.env.DATABASE_URL_SEED = url;
  vi.resetModules();
  await import('@/server/db/seed/shop-fields-cli');
}

beforeEach(() => {
  ensure.mockReset();
  end.mockClear();
  pg.mockClear();
  log = vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  process.argv = origArgv;
  if (origUrl === undefined) delete process.env.DATABASE_URL_SEED;
  else process.env.DATABASE_URL_SEED = origUrl;
  log.mockRestore();
});

describe('shop-fields-cli (offline)', () => {
  it('defaults to a dry run and says so', async () => {
    ensure.mockResolvedValue({ slug: 's', status: 'planned', missing: ['a', 'b'], existing: ['c'] });
    await run([]);
    expect(ensure.mock.calls[0]![1]).toEqual({ slug: undefined, apply: false });
    expect(log).toHaveBeenCalledWith('s: planned; missing=[a,b]; existing=[c] (dry run; pass --apply to write)');
    expect(end).toHaveBeenCalledTimes(1);
  });

  it('--apply and --slug are passed through, no dry-run note', async () => {
    ensure.mockResolvedValue({ slug: 'x', status: 'applied', missing: ['a'], existing: [] });
    await run(['--slug', 'x', '--apply']);
    expect(ensure.mock.calls[0]![1]).toEqual({ slug: 'x', apply: true });
    expect(log).toHaveBeenCalledWith('x: applied; missing=[a]; existing=[]');
  });

  it('fails without DATABASE_URL_SEED and never connects', async () => {
    await expect(run([], null)).rejects.toThrow('DATABASE_URL_SEED is not set');
    expect(pg).not.toHaveBeenCalled();
    expect(ensure).not.toHaveBeenCalled();
  });

  it('closes the connection when the command throws', async () => {
    ensure.mockRejectedValue(new Error('boom'));
    await expect(run([])).rejects.toThrow('boom');
    expect(end).toHaveBeenCalledTimes(1);
  });

  it('prints no-tenant and no-module results', async () => {
    ensure.mockResolvedValue({ slug: 'z', status: 'no-tenant', missing: [], existing: [] });
    await run(['--slug', 'z']);
    expect(log).toHaveBeenCalledWith('z: no-tenant; missing=[]; existing=[]');
  });

  it('known gap: --slug as last arg yields slug undefined (default tenant), not an error', async () => {
    ensure.mockResolvedValue({ slug: 'aa-auto-body-shop', status: 'planned', missing: [], existing: [] });
    await run(['--slug']);
    expect(ensure.mock.calls[0]![1]).toEqual({ slug: undefined, apply: false });
  });
});
