import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Gate tests for the draft demo generator (KOS-98). Synthetic data only. Every credential below is
// generated inside this file and never printed. Providers, database and Next.js server helpers are
// mocked, so no network call, worker, or hosting is started.

const h = vi.hoisted(() => ({
  env: {} as Record<string, unknown>,
  session: { kind: "sign_in" } as {
    kind: string;
    user?: unknown;
    role?: string;
  },
  withSystem: vi.fn(async () => ({})),
  withPlatform: vi.fn(async () => ({})),
  pullBrand: vi.fn(),
  fetchLogo: vi.fn(),
  createDemo: vi.fn(),
}));

vi.mock("@/server/env", async (orig) => {
  const real = await orig<typeof import("@/server/env")>();
  return { ...real, getEnv: () => h.env };
});
vi.mock("@/server/tenancy", () => ({
  withSystem: h.withSystem,
  withPlatform: h.withPlatform,
}));
vi.mock("@/server/admin", () => ({ decideAdminAccess: async () => h.session }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/server/demo-generator/brand-pull", () => ({
  pullBrand: h.pullBrand,
  fetchLogoDataUri: h.fetchLogo,
}));
vi.mock("@/server/demo-generator/store", () => ({
  createDemo: h.createDemo,
  revokeDemo: vi.fn(),
  unrevokeDemo: vi.fn(),
  archiveDemo: vi.fn(),
  resumeAfterReview: vi.fn(),
  buildNow: vi.fn(),
  setExpiry: vi.fn(),
  setLoomUrl: vi.fn(),
  overrideBrand: vi.fn(),
  markNotificationsRead: vi.fn(),
}));

import { parseEnv } from "@/server/env";
import {
  handleWorker,
  authorizeWorker,
  WORKER_ACTIONS,
} from "@/server/demo-generator/worker-api";
import {
  createManualDemoAction,
  importBatchAction,
  demoAction,
  readNotificationsAction,
} from "@/app/admin/demo-generator/actions";
import { POST } from "@/app/api/demo-worker/[action]/route";
import DemoSharePage from "@/app/demo/[shareKey]/page";

const fakeToken = () => randomBytes(24).toString("hex"); // 48 chars, test only
const base = {
  NODE_ENV: "test",
  APP_BASE_URL: "http://localhost:3000",
  DATABASE_URL: "postgres://x",
  DATABASE_URL_AUTH: "postgres://x",
  BETTER_AUTH_SECRET: "x".repeat(32),
  APP_ENCRYPTION_KEY: "y".repeat(32),
};
const JOB = "00000000-0000-4000-8000-000000000001";

function exampleForm() {
  const f = new FormData();
  f.set("name", "Example Remodeling");
  f.set("website", "https://example-remodeling.test");
  f.set("metro", "dfw");
  f.set("mainProblem", "P3");
  return f;
}
const msg = async (p: Promise<unknown>) => {
  try {
    await p;
    return "resolved";
  } catch (e) {
    return (e as Error).message;
  }
};

beforeEach(() => {
  vi.clearAllMocks();
  h.env = {};
  h.session = { kind: "sign_in" };
});

describe("flag defaults", () => {
  it("both flags are off and the worker token is unset when the environment sets nothing", () => {
    const env = parseEnv(base);
    expect(env.DEMO_GENERATOR_ENABLED).toBe(false);
    expect(env.DEMO_SHARE_LINKS_ENABLED).toBe(false);
    expect(env.DEMO_WORKER_TOKEN).toBeUndefined();
  });

  it("a worker token shorter than 32 characters is refused by the schema", () => {
    expect(() => parseEnv({ ...base, DEMO_WORKER_TOKEN: "short" })).toThrow(
      /DEMO_WORKER_TOKEN/,
    );
  });

  it("the checked-in env examples do not turn either flag on", async () => {
    const { readFileSync } = await import("node:fs");
    for (const f of ["../.env.example", ".env.dev.example"]) {
      let text = "";
      try {
        text = readFileSync(f, "utf8");
      } catch {
        continue;
      }
      expect(text).not.toMatch(/^\s*DEMO_GENERATOR_ENABLED\s*=\s*(true|1)/im);
      expect(text).not.toMatch(/^\s*DEMO_SHARE_LINKS_ENABLED\s*=\s*(true|1)/im);
    }
  });
});

describe("admin actions with the flag off (default)", () => {
  it("creating 'Example Remodeling' creates no demo and starts no brand pull", async () => {
    h.env = parseEnv(base);
    h.session = { kind: "ok", user: { id: "u" }, role: "admin" }; // even a signed-in admin
    expect(await msg(createManualDemoAction(exampleForm()))).toMatch(
      /not found/i,
    );
    expect(h.createDemo).not.toHaveBeenCalled();
    expect(h.pullBrand).not.toHaveBeenCalled();
    expect(h.fetchLogo).not.toHaveBeenCalled();
    expect(h.withPlatform).not.toHaveBeenCalled();
  });

  it("every other admin action also refuses and touches nothing", async () => {
    h.env = parseEnv(base);
    h.session = { kind: "ok", user: { id: "u" }, role: "admin" };
    const f = new FormData();
    f.set("id", JOB);
    f.set("op", "build_now");
    f.set("batch", "1");
    f.set("scan", "name,website");
    for (const run of [
      () => importBatchAction(f),
      () => demoAction(f),
      () => readNotificationsAction(),
    ])
      expect(await msg(run())).toMatch(/not found/i);
    expect(h.withPlatform).not.toHaveBeenCalled();
    expect(h.pullBrand).not.toHaveBeenCalled();
  });

  it("the public share page is a 404 with the flags off and does not read the database", async () => {
    h.env = parseEnv(base);
    expect(
      await msg(
        DemoSharePage({
          params: Promise.resolve({ shareKey: "x-" + "a".repeat(32) }),
        }),
      ),
    ).toBe("NEXT_NOT_FOUND");
    expect(h.withSystem).not.toHaveBeenCalled();
  });

  it("the share page stays a 404 when only the generator flag is on", async () => {
    h.env = parseEnv({ ...base, DEMO_GENERATOR_ENABLED: "true" });
    expect(
      await msg(
        DemoSharePage({
          params: Promise.resolve({ shareKey: "abc-" + "a".repeat(32) }),
        }),
      ),
    ).toBe("NEXT_NOT_FOUND");
    expect(h.withSystem).not.toHaveBeenCalled();
  });

  it("the share page stays a 404 when only the share flag is on", async () => {
    h.env = parseEnv({ ...base, DEMO_SHARE_LINKS_ENABLED: "true" });
    expect(
      await msg(
        DemoSharePage({
          params: Promise.resolve({ shareKey: "abc-" + "a".repeat(32) }),
        }),
      ),
    ).toBe("NEXT_NOT_FOUND");
    expect(h.withSystem).not.toHaveBeenCalled();
  });
});

describe("admin actions with the flag on but no authorization", () => {
  beforeEach(() => {
    h.env = parseEnv({ ...base, DEMO_GENERATOR_ENABLED: "true" });
  });

  for (const [label, session] of [
    ["no session", { kind: "sign_in" }],
    ["a signed-in user with no staff role", { kind: "forbidden" }],
    [
      "a staff user who has not finished the second factor",
      { kind: "second_factor" },
    ],
  ] as const) {
    it(`refuses ${label} and creates nothing`, async () => {
      h.session = session;
      expect(await msg(createManualDemoAction(exampleForm()))).toMatch(
        /do not have access/i,
      );
      const f = new FormData();
      f.set("id", JOB);
      f.set("op", "revoke");
      expect(await msg(demoAction(f))).toMatch(/do not have access/i);
      expect(await msg(importBatchAction(f))).toMatch(/do not have access/i);
      expect(await msg(readNotificationsAction())).toMatch(
        /do not have access/i,
      );
      expect(h.createDemo).not.toHaveBeenCalled();
      expect(h.pullBrand).not.toHaveBeenCalled();
      expect(h.withPlatform).not.toHaveBeenCalled();
    });
  }
});

describe("worker API gates", () => {
  it("flag off: 404 even with a correct token, and no database access", async () => {
    const token = fakeToken();
    h.env = parseEnv({ ...base, DEMO_WORKER_TOKEN: token });
    const res = await handleWorker("claim", { worker: "w" }, `Bearer ${token}`);
    expect(res.status).toBe(404);
    expect(authorizeWorker(`Bearer ${token}`)).toBe(false);
    expect(h.withSystem).not.toHaveBeenCalled();
  });

  describe("flag on with a configured token", () => {
    let token: string;
    beforeEach(() => {
      token = fakeToken();
      h.env = parseEnv({
        ...base,
        DEMO_GENERATOR_ENABLED: "true",
        DEMO_WORKER_TOKEN: token,
      });
    });

    const bad: [string, string | null][] = [
      ["no Authorization header", null],
      ["an empty header", ""],
      ["a header with no Bearer scheme", "not-a-bearer"],
      ["an empty bearer value", "Bearer "],
      ["a wrong token of the same length", "Bearer " + "f".repeat(48)],
      ["a wrong token of another length", "Bearer " + fakeToken().slice(0, 40)],
      ["a lowercase scheme", "bearer PLACEHOLDER"],
    ];
    for (const [label, header] of bad)
      for (const action of WORKER_ACTIONS)
        it(`rejects ${action} with ${label}`, async () => {
          const res = await handleWorker(
            action,
            { jobId: JOB, worker: "w" },
            header,
          );
          expect(res.status).toBe(401);
          expect(h.withSystem).not.toHaveBeenCalled();
        });

    it("rejects the token passed as a query-style or raw value without the Bearer prefix", async () => {
      expect((await handleWorker("claim", { worker: "w" }, token)).status).toBe(
        401,
      );
      expect(h.withSystem).not.toHaveBeenCalled();
    });

    it("accepts the correct token (reaches the database layer, which is mocked)", async () => {
      const res = await handleWorker(
        "heartbeat",
        { jobId: JOB },
        `Bearer ${token}`,
      );
      expect(res.status).toBe(200);
      expect(h.withSystem).toHaveBeenCalledTimes(1);
    });

    it("a valid token still gets 404 for an unknown action and 400 for a bad body", async () => {
      expect((await handleWorker("nope", {}, `Bearer ${token}`)).status).toBe(
        404,
      );
      expect(
        (await handleWorker("heartbeat", { jobId: "x" }, `Bearer ${token}`))
          .status,
      ).toBe(400);
      expect(h.withSystem).not.toHaveBeenCalled();
    });
  });

  it("flag on but token unset: every request is refused", async () => {
    h.env = parseEnv({ ...base, DEMO_GENERATOR_ENABLED: "true" });
    for (const header of [null, "Bearer ", "Bearer " + fakeToken()])
      expect(
        (await handleWorker("claim", { worker: "w" }, header)).status,
      ).toBe(401);
    expect(h.withSystem).not.toHaveBeenCalled();
  });

  it("refusals never echo the configured token", async () => {
    const token = fakeToken();
    h.env = parseEnv({
      ...base,
      DEMO_GENERATOR_ENABLED: "true",
      DEMO_WORKER_TOKEN: token,
    });
    const res = await handleWorker(
      "claim",
      { worker: "w" },
      "Bearer " + fakeToken(),
    );
    expect(JSON.stringify(res)).not.toContain(token);
  });
});

describe("worker HTTP route", () => {
  const call = (action: string, auth?: string) =>
    POST(
      new Request(`http://localhost/api/demo-worker/${action}`, {
        method: "POST",
        headers: auth ? { authorization: auth } : {},
        body: JSON.stringify({ worker: "w" }),
      }),
      { params: Promise.resolve({ action }) },
    );

  it("a request with no Authorization header is rejected (401) when the generator is on", async () => {
    h.env = parseEnv({
      ...base,
      DEMO_GENERATOR_ENABLED: "true",
      DEMO_WORKER_TOKEN: fakeToken(),
    });
    const res = await call("claim");
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(h.withSystem).not.toHaveBeenCalled();
  });

  it("with no flags set the route answers 404 with or without a header", async () => {
    h.env = parseEnv(base);
    expect((await call("claim")).status).toBe(404);
    expect((await call("claim", "Bearer " + fakeToken())).status).toBe(404);
    expect(h.withSystem).not.toHaveBeenCalled();
  });

  it("a wrong token over HTTP is rejected (401)", async () => {
    h.env = parseEnv({
      ...base,
      DEMO_GENERATOR_ENABLED: "true",
      DEMO_WORKER_TOKEN: fakeToken(),
    });
    expect((await call("claim", "Bearer " + fakeToken())).status).toBe(401);
    expect(h.withSystem).not.toHaveBeenCalled();
  });
});
