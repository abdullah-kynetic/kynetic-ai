import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { issueInvoice, createInvoice } from "@/server/invoices";
import { stopJobs } from "@/server/jobs";
import {
  adapterCtx,
  CONNECT_STATE_TTL_MS,
  completePaymentConnection,
  disconnectPaymentConnection,
  listPaymentConnections,
  startPaymentConnection,
} from "@/server/payments/connections";
import type { PaymentProvider } from "@/server/payments/adapters";
import { ctx, IDS } from "../../helpers/fixtures";
import {
  LINE,
  newCustomer,
  NOON,
  setupMoney,
  type MoneyEnv,
} from "../../helpers/money";
import { StubProcessor } from "../../helpers/stub-payments";

// SPEC-3-03 (S3-14). Connections table and service, stub only: no processor is called.

const base = new StubProcessor();
const stub = Object.assign(Object.create(base) as StubProcessor, {
  async connect() {
    return {
      authorizeUrl: "https://stub.pay.invalid/authorize",
      connection: {
        status: "pending" as const,
        externalAccountId: null,
        capabilities: base.capabilities(),
      },
    };
  },
  async completeConnect(_c: unknown, q: Record<string, string>) {
    return {
      status: "active" as const,
      externalAccountId: q.account ?? "acct_stub_1",
      capabilities: base.capabilities(),
    };
  },
}) as unknown as PaymentProvider;
const adapter = (id: string): PaymentProvider =>
  id === "stripe"
    ? stub
    : (() => {
        throw new Error("not implemented");
      })();

let env: MoneyEnv;
beforeAll(async () => {
  env = await setupMoney();
});
afterAll(async () => {
  await stopJobs();
  await env?.tdb.drop();
});

describe("SPEC-3-03 payment connections", () => {
  it("SPEC-3-03-A2 every tenant has exactly one Manual connection, and a new tenant gets one", async () => {
    const rows = await env.tdb
      .admin`select tenant_id, count(*)::int n from payment_connections
      where provider = 'manual' group by tenant_id`;
    const tenants = await env.tdb.admin`select count(*)::int n from tenants`;
    expect(rows.length).toBe(tenants[0].n);
    expect(rows.every((r) => r.n === 1)).toBe(true);

    const [t] = await env.tdb
      .admin`insert into tenants (slug, name, status, plan, timezone)
      values ('conn-new', 'Conn New', 'active', 'founding', 'America/Chicago') returning id`;
    const fresh = await env.tdb
      .admin`select provider, status, is_default from payment_connections where tenant_id = ${t.id}`;
    expect(fresh).toEqual([
      { provider: "manual", status: "active", is_default: true },
    ]);

    await expect(
      env.tdb
        .admin`insert into payment_connections (tenant_id, provider) values (${t.id}, 'manual')`,
    ).rejects.toThrow();
    const listed = await listPaymentConnections(ctx.ownerA(), {
      db: env.appDb,
    });
    expect(listed[0]).toMatchObject({
      provider: "manual",
      status: "active",
      isDefault: true,
    });
    expect(JSON.stringify(listed)).not.toMatch(/nonce/i);
  });

  it("SPEC-3-03-A3 the connect state is single-use, tenant-bound, signed and expires", async () => {
    const started = await startPaymentConnection(
      ctx.ownerA(),
      { provider: "stripe" },
      { db: env.appDb, adapter },
    );
    expect(started.connection.status).toBe("pending");
    expect(started.authorizeUrl).toBe("https://stub.pay.invalid/authorize");

    // tenant B cannot use tenant A's state, and the attempt does not burn it
    await expect(
      completePaymentConnection(
        ctx.ownerB(),
        { state: started.state },
        { db: env.appDb, adapter },
      ),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    // a tampered state is refused
    await expect(
      completePaymentConnection(
        ctx.ownerA(),
        { state: started.state.slice(0, -2) + "xx" },
        { db: env.appDb, adapter },
      ),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    // an expired state is refused
    await expect(
      completePaymentConnection(
        ctx.ownerA(),
        { state: started.state },
        {
          db: env.appDb,
          adapter,
          now: () => new Date(Date.now() + CONNECT_STATE_TTL_MS + 1000),
        },
      ),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });

    const done = await completePaymentConnection(
      ctx.ownerA(),
      { state: started.state, query: { account: "acct_a" } },
      { db: env.appDb, adapter },
    );
    expect(done).toMatchObject({
      status: "active",
      externalAccountId: "acct_a",
    });
    // second use is refused
    await expect(
      completePaymentConnection(
        ctx.ownerA(),
        { state: started.state },
        { db: env.appDb, adapter },
      ),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    // an already-connected processor cannot be started again; Manual is always connected
    await expect(
      startPaymentConnection(
        ctx.ownerA(),
        { provider: "stripe" },
        { db: env.appDb, adapter },
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      startPaymentConnection(
        ctx.ownerA(),
        { provider: "manual" },
        { db: env.appDb, adapter },
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      startPaymentConnection(
        ctx.staffA(),
        { provider: "square" },
        { db: env.appDb, adapter },
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("SPEC-3-03-A4 disconnect with open requests is refused without acknowledgement", async () => {
    const [conn] = (
      await listPaymentConnections(ctx.ownerA(), { db: env.appDb })
    ).filter((c) => c.provider === "stripe");
    const contactId = await newCustomer(env, { consent: "email" });
    const inv = await createInvoice(
      ctx.ownerA(),
      { contactId, lines: [LINE] },
      { db: env.appDb },
    );
    await issueInvoice(ctx.ownerA(), inv.invoice.id, {
      db: env.appDb,
      now: NOON,
      paymentsEnabled: true,
      provider: { adapter: stub, ctx: adapterCtx(IDS.tenantA, conn) },
    });

    await expect(
      disconnectPaymentConnection(
        ctx.ownerA(),
        { id: conn.id, confirm: true },
        { db: env.appDb, adapter },
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(
      (await listPaymentConnections(ctx.ownerA(), { db: env.appDb })).find(
        (c) => c.id === conn.id,
      )?.status,
    ).toBe("active");
    await expect(
      disconnectPaymentConnection(
        ctx.ownerA(),
        { id: conn.id, confirm: false, acknowledge: true },
        { db: env.appDb, adapter },
      ),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    await expect(
      disconnectPaymentConnection(
        ctx.staffA(),
        { id: conn.id, confirm: true, acknowledge: true },
        { db: env.appDb, adapter },
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    const res = await disconnectPaymentConnection(
      ctx.ownerA(),
      { id: conn.id, confirm: true, acknowledge: true },
      { db: env.appDb, adapter },
    );
    expect(res.openRequests).toBe(1);
    expect(res.connection).toMatchObject({
      status: "disconnected",
      isDefault: false,
    });
    expect(res.connection.endedAt).not.toBeNull();
    // repeat is a no-op
    const again = await disconnectPaymentConnection(
      ctx.ownerA(),
      { id: conn.id, confirm: true },
      { db: env.appDb, adapter },
    );
    expect(again.connection.endedAt).toBe(res.connection.endedAt);
    // Manual can never be disconnected
    const manual = (
      await listPaymentConnections(ctx.ownerA(), { db: env.appDb })
    )[0]!;
    await expect(
      disconnectPaymentConnection(
        ctx.ownerA(),
        { id: manual.id, confirm: true, acknowledge: true },
        { db: env.appDb, adapter },
      ),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });
});
