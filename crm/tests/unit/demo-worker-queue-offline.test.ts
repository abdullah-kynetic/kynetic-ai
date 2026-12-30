import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import net from "node:net";
import { readFileSync } from "node:fs";
import { parseBrandHtml } from "@/server/demo-generator/brand-pull";
import { buildBrief } from "@/server/demo-generator/brief";
import { buildCustomValues } from "@/server/demo-generator/custom-values";
import { manualCard } from "@/server/demo-generator/problem-card";
import {
  MAX_BUILD_ATTEMPTS,
  LIMIT_RETRY_MINUTES,
} from "@/server/demo-generator/constants";
import {
  failureOutcome,
  isStaleRunning,
  limitOutcome,
  STALE_HEARTBEAT_MINUTES,
} from "@/server/demo-generator/queue-policy";
import {
  processJob,
  type ClaimedJob,
  type WorkerDeps,
} from "@/server/demo-generator/worker-core";
import type { ClaudeRunner } from "@/server/demo-generator/claude-runner";

const netCalls: string[] = [];
beforeAll(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (u: unknown) => {
      netCalls.push(`fetch ${String(u)}`);
      throw new Error("network blocked in offline test");
    }),
  );
  vi.spyOn(net.Socket.prototype, "connect").mockImplementation(function () {
    netCalls.push("socket");
    throw new Error("network blocked in offline test");
  });
});
afterAll(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  expect(netCalls).toEqual([]);
});

const brand = parseBrandHtml(
  readFileSync("tests/fixtures/demo-generator/sample-site.html", "utf8"),
  readFileSync("tests/fixtures/demo-generator/sample-site.css", "utf8"),
  "https://www.northstarkb.test/",
);
const card = manualCard({
  name: "Northstar Kitchen & Bath",
  website: "https://www.northstarkb.test",
  metro: "dfw",
  mainProblem: "P3",
});
const values = buildCustomValues({
  slug: "northstar",
  businessName: card.name,
  website: card.website,
  metro: "dfw",
  brand,
  card,
  ownerFirstName: "Dana",
});
const claimedFor = (id: string): ClaimedJob => ({
  job: { id, attempt: 1 },
  demo: {
    id: `d-${id}`,
    slug: "northstar",
    businessName: card.name,
    websiteUrl: card.website,
    mainProblem: "P3",
    customValues: values,
    problemCard: card,
    buildBrief: buildBrief({ card, values, slug: "northstar" }),
  },
});

// Fake queue: mirrors the portal's job table using only the pure policy functions.
type Job = {
  id: string;
  status:
    "queued" | "running" | "waiting_for_reset" | "done" | "failed" | "paused";
  attempts: number;
  nextAttemptAt: Date;
  heartbeatAt: Date | null;
  outputsPosted: number;
};
class FakeQueue {
  jobs = new Map<string, Job>();
  api: string[] = [];
  enqueue(id: string, at: Date) {
    // duplicate enqueue of an id that is already live is ignored
    const j = this.jobs.get(id);
    if (j && ["queued", "running", "waiting_for_reset"].includes(j.status))
      return false;
    this.jobs.set(id, {
      id,
      status: "queued",
      attempts: 0,
      nextAttemptAt: at,
      heartbeatAt: null,
      outputsPosted: 0,
    });
    return true;
  }
  claim(now: Date): Job | null {
    for (const j of this.jobs.values())
      if (
        (j.status === "queued" || j.status === "waiting_for_reset") &&
        j.nextAttemptAt <= now
      ) {
        j.status = "running";
        j.attempts += 1;
        j.heartbeatAt = now;
        return j;
      }
    return null;
  }
  reapStale(now: Date) {
    for (const j of this.jobs.values())
      if (j.status === "running" && isStaleRunning(j.heartbeatAt, null, now)) {
        j.status = "queued";
        j.nextAttemptAt = now;
      }
  }
  // applies the worker's api calls like the portal would
  apiFor(j: Job, now: Date): WorkerDeps["api"] {
    return async (action, body) => {
      this.api.push(`${j.id}:${action}`);
      if (action === "outputs") {
        j.outputsPosted += 1;
        j.status = "done";
      }
      if (action === "limit") {
        j.attempts -= 1;
        const o = limitOutcome((body.resetAt as string) ?? null, now);
        j.status = o.status;
        j.nextAttemptAt = o.nextAttemptAt;
      }
      if (action === "fail") {
        const o = failureOutcome(j.attempts, now);
        j.status = o.status;
        if (o.nextAttemptAt) j.nextAttemptAt = o.nextAttemptAt;
      }
      if (action === "brand-check")
        return { ok: true, proceed: body.confidence !== "low" };
      return { ok: true, proceed: true };
    };
  }
}
const baseDeps = (
  api: WorkerDeps["api"],
  over: Partial<WorkerDeps> = {},
): WorkerDeps => ({
  api,
  claude: null,
  workDir: "/tmp/offline",
  screenshot: async () => ({ desktop: "/tmp/d.jpg", mobile: "/tmp/m.jpg" }),
  readScreenshotDataUri: async () => "data:image/jpeg;base64,AAAA",
  ...over,
});
const min = (n: number) => n * 60_000;
const T0 = new Date("2026-12-25T12:00:00Z");

describe("worker retries with a fake queue", () => {
  it("a failing build retries with growing back-off and fails after MAX_BUILD_ATTEMPTS", async () => {
    const q = new FakeQueue();
    q.enqueue("j1", T0);
    let now = T0;
    const boom = vi.fn().mockRejectedValue(new Error("browser crashed"));
    const waits: number[] = [];
    for (let i = 0; i < 10; i++) {
      const j = q.claim(now);
      if (!j) {
        now = new Date(q.jobs.get("j1")!.nextAttemptAt);
        continue;
      }
      const r = await processJob(
        claimedFor("j1"),
        baseDeps(q.apiFor(j, now), { screenshot: boom }),
      );
      expect(r.result).toBe("failed");
      if (j.status === "queued")
        waits.push(j.nextAttemptAt.getTime() - now.getTime());
      if (j.status === "failed") break;
    }
    const j = q.jobs.get("j1")!;
    expect(j.status).toBe("failed");
    expect(j.attempts).toBe(MAX_BUILD_ATTEMPTS);
    expect(waits).toEqual([min(5), min(10)]);
    expect(j.outputsPosted).toBe(0);
  });
  it("a job that fails once then succeeds ends done with exactly one outputs post", async () => {
    const q = new FakeQueue();
    q.enqueue("j2", T0);
    const flaky = vi
      .fn()
      .mockRejectedValueOnce(new Error("timeout"))
      .mockResolvedValue({ desktop: "/d", mobile: "/m" });
    let now = T0;
    let j = q.claim(now)!;
    expect(
      (
        await processJob(
          claimedFor("j2"),
          baseDeps(q.apiFor(j, now), { screenshot: flaky }),
        )
      ).result,
    ).toBe("failed");
    expect(q.claim(now)).toBeNull(); // not due yet
    now = new Date(now.getTime() + min(5));
    j = q.claim(now)!;
    expect(
      (
        await processJob(
          claimedFor("j2"),
          baseDeps(q.apiFor(j, now), { screenshot: flaky }),
        )
      ).result,
    ).toBe("done");
    expect(j.status).toBe("done");
    expect(j.outputsPosted).toBe(1);
    expect(j.attempts).toBe(2);
  });
  it("a usage limit does not use up an attempt and waits for the reset", async () => {
    const q = new FakeQueue();
    q.enqueue("j3", T0);
    const limit: ClaudeRunner = async () => ({
      ok: false,
      kind: "usage_limit",
      resetAt: "2026-12-25T15:00:00Z",
      message: "limit",
    });
    const j = q.claim(T0)!;
    expect(
      (
        await processJob(
          claimedFor("j3"),
          baseDeps(q.apiFor(j, T0), { claude: limit }),
        )
      ).result,
    ).toBe("waiting_for_reset");
    expect(j.status).toBe("waiting_for_reset");
    expect(j.attempts).toBe(0);
    expect(j.nextAttemptAt.toISOString()).toBe("2026-12-25T15:01:00.000Z");
    expect(q.claim(new Date("2026-12-25T15:00:30Z"))).toBeNull();
    expect(q.claim(new Date("2026-12-25T15:01:00Z"))).toBe(j);
  });
  it("limit without a reset time waits LIMIT_RETRY_MINUTES", () => {
    expect(limitOutcome(null, T0).nextAttemptAt.getTime() - T0.getTime()).toBe(
      min(LIMIT_RETRY_MINUTES),
    );
  });
});

describe("duplicate jobs", () => {
  it("enqueueing the same live job twice is ignored; claiming twice yields one claim", () => {
    const q = new FakeQueue();
    expect(q.enqueue("d1", T0)).toBe(true);
    expect(q.enqueue("d1", T0)).toBe(false);
    expect(q.claim(T0)).not.toBeNull();
    expect(q.claim(T0)).toBeNull();
    expect(q.enqueue("d1", T0)).toBe(false); // running
  });
  it("processing the same claimed job twice produces identical outputs (deterministic and idempotent)", async () => {
    const posted: unknown[] = [];
    const api: WorkerDeps["api"] = async (a, b) => {
      if (a === "outputs") posted.push(b.outputs);
      return { ok: true, proceed: true };
    };
    const c = claimedFor("dup");
    expect((await processJob(c, baseDeps(api))).result).toBe("done");
    expect((await processJob(c, baseDeps(api))).result).toBe("done");
    expect(posted).toHaveLength(2);
    expect(posted[0]).toEqual(posted[1]);
  });
  it("a stalled running job is requeued and not left running; a fresh heartbeat is left alone", () => {
    const q = new FakeQueue();
    q.enqueue("s1", T0);
    q.enqueue("s2", T0);
    const s1 = q.claim(T0)!;
    const s2 = q.claim(T0)!;
    s2.heartbeatAt = new Date(T0.getTime() + min(STALE_HEARTBEAT_MINUTES));
    q.reapStale(new Date(T0.getTime() + min(STALE_HEARTBEAT_MINUTES) + 1));
    expect(s1.status).toBe("queued");
    expect(s2.status).toBe("running");
  });
});

describe("failed jobs", () => {
  it("a failing api call inside fail reporting does not throw out of the worker", async () => {
    const api: WorkerDeps["api"] = async (a) => {
      if (a === "fail") throw new Error("portal down");
      return { ok: true, proceed: true };
    };
    const r = await processJob(
      claimedFor("f1"),
      baseDeps(api, {
        screenshot: async () => {
          throw new Error("x");
        },
      }),
    );
    expect(r.result).toBe("failed");
    expect(r.log.at(-1)).toBe("Failed: x");
  });
  it("invalid custom values fail the job with a message and post no outputs", async () => {
    const calls: string[] = [];
    const bad = {
      ...claimedFor("f2"),
      demo: { ...claimedFor("f2").demo, customValues: { nope: true } },
    };
    const r = await processJob(
      bad,
      baseDeps(async (a) => {
        calls.push(a);
        return { ok: true, proceed: true };
      }),
    );
    expect(r.result).toBe("failed");
    expect(calls).toEqual(["fail"]);
  });
  it("a claude failure keeps the deterministic build (job still done)", async () => {
    const claude: ClaudeRunner = async (p) =>
      p.includes("checking whether brand values")
        ? { ok: true, text: '{"confidence":"high","reason":"ok"}' }
        : ({ ok: false, kind: "error", message: "exit 1" } as never);
    const posted: string[] = [];
    const r = await processJob(
      claimedFor("f3"),
      baseDeps(
        async (a, b) => {
          if (a === "outputs")
            posted.push((b.outputs as { generatedBy: string }).generatedBy);
          return { ok: true, proceed: true };
        },
        { claude },
      ),
    );
    expect(r.result).toBe("done");
    expect(posted).toEqual(["deterministic"]);
  });
  it("low-confidence brand check pauses, never builds, never retries by itself", async () => {
    const calls: string[] = [];
    const claude: ClaudeRunner = async () => ({
      ok: true,
      text: '{"confidence":"low","reason":"mismatch"}',
    });
    const r = await processJob(
      claimedFor("f4"),
      baseDeps(
        async (a, b) => {
          calls.push(a);
          return { ok: true, proceed: b.confidence !== "low" };
        },
        { claude },
      ),
    );
    expect(r.result).toBe("paused_for_review");
    expect(calls).toEqual(["brand-check"]);
  });
});
