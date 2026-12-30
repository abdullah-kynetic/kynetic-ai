import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { FakeEmailProvider } from "@/server/adapters/email/fake";
import { FakeSmsProvider } from "@/server/adapters/sms/fake";
import { withTenant } from "@/server/tenancy";
import {
  convertAcceptedQuote,
  convertQuote,
  getInvoice,
  issueInvoice,
  sendFirstReminder,
  sendInvoice,
  sendReceipt,
} from "@/server/invoices";
import { moduleConfig } from "@/server/invoices/config";
import {
  issuedLegs,
  postIssued,
  postVoid,
} from "@/server/invoices/ledger-post";
import { stopJobs } from "@/server/jobs";
import { acceptPublicQuote, createQuote, sendQuote } from "@/server/quotes";
import { ctx, IDS } from "../../helpers/fixtures";
import {
  GATE_OPEN,
  LINE,
  newCustomer,
  NOON,
  setupMoney,
  type MoneyEnv,
} from "../../helpers/money";
import { StubProcessor } from "../../helpers/stub-payments";

// KOS-166. Offline tests: an accepted quote makes a DRAFT invoice and nothing is sent. Synthetic data,
// fake providers only. Any real network call fails the test (fetch is replaced in beforeEach).

let env: MoneyEnv;
// Used only to get a quote to "sent" so it can be accepted. Never used for invoice sends.
const quoteMail = new FakeEmailProvider();
// Every invoice-side send goes through these: their counters must stay at zero.
const invMail = new FakeEmailProvider();
const invSms = new FakeSmsProvider();
const stubPay = new StubProcessor();
const counters = () => ({
  email: invMail.sent.length,
  sms: invSms.sent.length,
  paymentRefunds: stubPay.refunds.length,
});

const fetchSpy = vi.fn(async (input: unknown) => {
  throw new Error(`Unmocked network call: ${String(input)}`);
});

beforeAll(async () => {
  env = await setupMoney();
});
afterAll(async () => {
  await stopJobs();
  await env?.tdb.drop();
});
beforeEach(() => {
  fetchSpy.mockClear();
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  vi.unstubAllGlobals();
  expect(fetchSpy).not.toHaveBeenCalled();
});

const THOUSAND = {
  ...LINE,
  description: "Synthetic job",
  unitPriceMinor: 100000,
};

async function acceptedQuote(
  opts: { lines?: (typeof THOUSAND)[]; taxRateBps?: number } = {},
) {
  const contactId = await newCustomer(env, { consent: "email" });
  const q = await createQuote(
    ctx.ownerA(),
    {
      title: "Synthetic quote",
      contactId,
      validUntil: "2026-12-31",
      taxRateBps: opts.taxRateBps ?? 0,
      taxLabel: opts.taxRateBps ? "Sales tax" : undefined,
      lines: opts.lines ?? [THOUSAND],
    },
    { db: env.appDb },
  );
  const sent = await sendQuote(
    ctx.ownerA(),
    q.quote.id,
    { channel: "email" },
    {
      db: env.appDb,
      now: NOON,
      gate: GATE_OPEN,
      emailProvider: quoteMail,
      flagEnabled: true,
    },
  );
  const token = (sent as { url: string }).url.split("/q/")[1]!;
  const accept = () =>
    acceptPublicQuote(
      token,
      { name: "Pat Synthetic", agree: true },
      { db: env.appDb, now: NOON },
    );
  return { quoteId: q.quote.id, contactId, accept };
}
const invoicesFor = (quoteId: string) =>
  env.tdb
    .admin`select id, status, kind, total_minor, subtotal_minor, tax_minor from invoices where quote_id = ${quoteId}`;

describe("KOS-166 from-quote: accepted quote makes one draft, nothing is sent", () => {
  it("accepting a $1,000 quote twice creates one draft invoice and the fake providers stay at zero", async () => {
    const before = counters();
    const { quoteId, accept } = await acceptedQuote();
    expect(await accept()).toMatchObject({ status: "accepted" });
    expect(await accept()).toMatchObject({ status: "already_accepted" });
    const rows = await invoicesFor(quoteId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "draft", kind: "invoice" });
    expect(Number(rows[0]!.total_minor)).toBe(100000);
    // No invoice link, delivery or ledger entry exists: the draft is not issued.
    const [n] = await env.tdb.admin`select
      (select count(*)::int from invoice_links where invoice_id = ${rows[0]!.id}) as links,
      (select count(*)::int from invoice_deliveries where invoice_id = ${rows[0]!.id}) as deliveries,
      (select count(*)::int from ledger_transactions where source_id = ${rows[0]!.id}) as ledger`;
    expect(n).toMatchObject({ links: 0, deliveries: 0, ledger: 0 });
    expect(counters()).toEqual(before);
    // The only email the quote path made is the quote itself.
    expect(invMail.sent).toHaveLength(0);
    expect(invSms.sent).toHaveLength(0);
    expect(stubPay.refunds).toHaveLength(0);
    // convertQuote after accept returns the same draft.
    const again = await convertQuote(ctx.ownerA(), quoteId, { db: env.appDb });
    expect(again.invoice.id).toBe(rows[0]!.id);
    expect(await invoicesFor(quoteId)).toHaveLength(1);
  });

  it("totals: optional lines are not billed, tax matches the quote, and the invoice total equals the quote total", async () => {
    const { quoteId, accept } = await acceptedQuote({
      taxRateBps: 725,
      lines: [
        { ...THOUSAND, unitPriceMinor: 100000, taxable: true } as never,
        { ...THOUSAND, description: "Extra", unitPriceMinor: 25050 },
        {
          ...THOUSAND,
          description: "Upgrade",
          unitPriceMinor: 99999,
          optional: true,
        } as never,
      ],
    });
    await accept();
    const [inv] = await invoicesFor(quoteId);
    const [q] = await env.tdb
      .admin`select total_minor, subtotal_minor, tax_minor from quotes where id = ${quoteId}`;
    expect(inv!.total_minor).toBe(q!.total_minor);
    expect(inv!.subtotal_minor).toBe(q!.subtotal_minor);
    expect(inv!.tax_minor).toBe(q!.tax_minor);
    expect(Number(inv!.subtotal_minor)).toBe(125050); // the $999.99 optional line is excluded
    expect(Number(inv!.tax_minor)).toBe(Math.round((100000 * 725) / 10000));
    expect(Number(inv!.total_minor)).toBe(125050 + 7250);
    const lines = await env.tdb
      .admin`select count(*)::int as n from invoice_lines where invoice_id = ${inv!.id}`;
    expect(lines[0]!.n).toBe(2);
  });

  it("disabled flags: auto_convert=false makes no draft on accept; invoices module off makes nothing; manual convert still works", async () => {
    const a = await acceptedQuote();
    await env.tdb
      .admin`update tenant_modules set config = '{"auto_convert": false}'::jsonb where module_key = 'quotes' and tenant_id = ${IDS.tenantA}`;
    await a.accept();
    expect(await invoicesFor(a.quoteId)).toHaveLength(0);
    const converted = await convertQuote(ctx.ownerA(), a.quoteId, {
      db: env.appDb,
    });
    expect(converted.invoice.status).toBe("draft");
    expect(await invoicesFor(a.quoteId)).toHaveLength(1);
    await env.tdb
      .admin`update tenant_modules set config = '{}'::jsonb where module_key = 'quotes' and tenant_id = ${IDS.tenantA}`;

    const b = await acceptedQuote();
    await env.tdb
      .admin`update tenant_modules set enabled = false where module_key = 'invoices' and tenant_id = ${IDS.tenantA}`;
    try {
      await b.accept();
      expect(await invoicesFor(b.quoteId)).toHaveLength(0);
      await expect(
        convertQuote(ctx.ownerA(), b.quoteId, { db: env.appDb }),
      ).rejects.toMatchObject({ code: expect.any(String) });
    } finally {
      await env.tdb
        .admin`update tenant_modules set enabled = true where module_key = 'invoices' and tenant_id = ${IDS.tenantA}`;
    }
    expect(counters()).toEqual({ email: 0, sms: 0, paymentRefunds: 0 });
  });

  it("only an accepted quote converts (draft quote -> CONFLICT)", async () => {
    const contactId = await newCustomer(env, { consent: "email" });
    const q = await createQuote(
      ctx.ownerA(),
      { title: "Not accepted", contactId, lines: [THOUSAND] },
      { db: env.appDb },
    );
    await expect(
      convertQuote(ctx.ownerA(), q.quote.id, { db: env.appDb }),
    ).rejects.toMatchObject({
      code: "CONFLICT",
    });
  });

  it("another tenant cannot convert or read the draft, and tenant B gains no invoice", async () => {
    // Tenant B has the modules on, so the refusal below comes from row-level isolation, not a module gate.
    await env.tdb
      .admin`insert into tenant_modules (tenant_id, module_key, enabled) values
      (${IDS.tenantB}, 'quotes', true), (${IDS.tenantB}, 'invoices', true)
      on conflict (tenant_id, module_key) do update set enabled = true`;
    const countB = async () =>
      (
        await env.tdb
          .admin`select count(*)::int as n from invoices where tenant_id = ${IDS.tenantB}`
      )[0]!.n as number;
    const bBefore = await countB();
    const { quoteId, accept } = await acceptedQuote();
    await accept();
    const [inv] = await invoicesFor(quoteId);
    await expect(
      convertQuote(ctx.ownerB(), quoteId, { db: env.appDb }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      getInvoice(ctx.ownerB(), inv!.id as string, { db: env.appDb }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await countB()).toBe(bBefore); // tenant B gained no invoice
  });

  it("convertAcceptedQuote on a quote that is not accepted throws CONFLICT and makes no invoice", async () => {
    const contactId = await newCustomer(env, { consent: "email" });
    const q = await createQuote(
      ctx.ownerA(),
      { title: "Direct call", contactId, lines: [THOUSAND] },
      { db: env.appDb },
    );
    await expect(
      withTenant(
        ctx.ownerA(),
        (tx) => convertAcceptedQuote(tx, q.quote.id, { onAccept: true }),
        {
          db: env.appDb,
        },
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await invoicesFor(q.quote.id)).toHaveLength(0);
  });
});

describe("KOS-166 config: moduleConfig reads only the caller tenant", () => {
  it("returns {} with no row or a non-object, and each tenant sees its own config", async () => {
    await env.tdb
      .admin`insert into tenant_modules (tenant_id, module_key, enabled, config) values (${IDS.tenantB}, 'invoices', true, '{"first_reminder": false}'::jsonb)
      on conflict (tenant_id, module_key) do update set config = '{"first_reminder": false}'::jsonb`;
    await env.tdb
      .admin`update tenant_modules set config = '{"first_reminder": true}'::jsonb where module_key = 'invoices' and tenant_id = ${IDS.tenantA}`;
    const a = await withTenant(
      ctx.ownerA(),
      (tx) => moduleConfig(tx, "invoices"),
      {
        db: env.appDb,
      },
    );
    const b = await withTenant(
      ctx.ownerB(),
      (tx) => moduleConfig(tx, "invoices"),
      {
        db: env.appDb,
      },
    );
    expect(a).toEqual({ first_reminder: true });
    expect(b).toEqual({ first_reminder: false });
    // Tenant B has no quotes row: empty object.
    expect(
      await withTenant(ctx.ownerB(), (tx) => moduleConfig(tx, "quotes"), {
        db: env.appDb,
      }),
    ).toEqual({});
    // A JSON array is not a config object.
    await env.tdb
      .admin`update tenant_modules set config = '[1,2]'::jsonb where module_key = 'invoices' and tenant_id = ${IDS.tenantB}`;
    expect(
      await withTenant(ctx.ownerB(), (tx) => moduleConfig(tx, "invoices"), {
        db: env.appDb,
      }),
    ).toEqual({});
    await env.tdb
      .admin`update tenant_modules set config = '{}'::jsonb where module_key = 'invoices'`;
  });
});

describe("KOS-166 ledger-post: legs balance and posting is idempotent", () => {
  const base = {
    kind: "invoice" as const,
    subtotalMinor: 100000,
    taxMinor: 7250,
    totalMinor: 107250,
  };
  const sum = (legs: ReturnType<typeof issuedLegs>, side: "debit" | "credit") =>
    legs.filter((l) => l.side === side).reduce((s, l) => s + l.amountMinor, 0);

  it("issued legs balance for invoice, deposit and zero-tax cases", () => {
    const inv = issuedLegs(base);
    expect(sum(inv, "debit")).toBe(sum(inv, "credit"));
    expect(inv.map((l) => l.account)).toEqual([
      "receivable",
      "revenue",
      "tax_collected",
    ]);
    const dep = issuedLegs({ ...base, kind: "deposit" });
    expect(dep.map((l) => l.account)).toContain("customer_deposits");
    expect(dep.map((l) => l.account)).not.toContain("revenue");
    const noTax = issuedLegs({
      kind: "invoice",
      subtotalMinor: 100000,
      taxMinor: 0,
      totalMinor: 100000,
    });
    expect(noTax.map((l) => l.account)).toEqual(["receivable", "revenue"]);
    expect(sum(noTax, "debit")).toBe(sum(noTax, "credit"));
  });

  it("a draft posts nothing; issuing posts once; postIssued twice does not double-post; void reverses to zero", async () => {
    const { quoteId, accept } = await acceptedQuote();
    await accept();
    const [draft] = await invoicesFor(quoteId);
    const ledgerCount = async (id: string) =>
      (
        await env.tdb
          .admin`select count(*)::int as n from ledger_transactions where source_id = ${id}`
      )[0]!.n as number;
    expect(await ledgerCount(draft!.id as string)).toBe(0);

    const issued = await issueInvoice(ctx.ownerA(), draft!.id as string, {
      db: env.appDb,
      now: NOON,
    });
    expect(await ledgerCount(issued.invoice.id)).toBe(1);
    const [row] = await env.tdb
      .admin`select * from invoices where id = ${issued.invoice.id}`;
    const inv = {
      id: row!.id,
      tenantId: row!.tenant_id,
      kind: row!.kind,
      subtotalMinor: Number(row!.subtotal_minor),
      taxMinor: Number(row!.tax_minor),
      totalMinor: Number(row!.total_minor),
    } as never;
    await withTenant(
      ctx.ownerA(),
      (tx) => postIssued(tx, inv, NOON.toISOString()),
      {
        db: env.appDb,
      },
    );
    expect(await ledgerCount(issued.invoice.id)).toBe(1);

    await withTenant(
      ctx.ownerA(),
      (tx) => postVoid(tx, inv, 0, NOON.toISOString()),
      {
        db: env.appDb,
      },
    );
    expect(await ledgerCount(issued.invoice.id)).toBe(2);
    const net = await env.tdb
      .admin`select coalesce(sum(case when e.side='debit' then e.amount_minor else -e.amount_minor end),0)::int as net
      from ledger_entries e join ledger_transactions t on t.id = e.transaction_id where t.source_id = ${issued.invoice.id} and e.account = 'receivable'`;
    expect(net[0]!.net).toBe(0);
    // Nothing was sent by issuing.
    expect(counters()).toEqual({ email: 0, sms: 0, paymentRefunds: 0 });
  });

  it("postVoid on an invoice that was never issued posts nothing", async () => {
    const { quoteId, accept } = await acceptedQuote();
    await accept();
    const [draft] = await invoicesFor(quoteId);
    const res = await withTenant(
      ctx.ownerA(),
      (tx) =>
        postVoid(
          tx,
          {
            id: draft!.id,
            tenantId: IDS.tenantA,
            kind: "invoice",
            subtotalMinor: 100000,
            taxMinor: 0,
            totalMinor: 100000,
          } as never,
          0,
          NOON.toISOString(),
        ),
      { db: env.appDb },
    );
    expect(res).toBeNull();
  });
});

describe("KOS-166 send: disabled flags and tenant access keep every provider at zero", () => {
  async function issuedInvoice() {
    const { quoteId, accept } = await acceptedQuote();
    await accept();
    const [d] = await invoicesFor(quoteId);
    const out = await issueInvoice(ctx.ownerA(), d!.id as string, {
      db: env.appDb,
      now: NOON,
    });
    return out.invoice;
  }
  const deps = (over: Record<string, unknown> = {}) => ({
    db: env.appDb,
    now: NOON,
    emailProvider: invMail,
    smsProvider: invSms,
    ...over,
  });

  it("INVOICES_SEND_ENABLED off -> blocked flag_off, no provider call, no delivery row", async () => {
    const inv = await issuedInvoice();
    expect(
      await sendInvoice(
        ctx.ownerA(),
        inv.id,
        { channel: "email" },
        deps({ flagEnabled: false }),
      ),
    ).toEqual({ status: "blocked", reason: "flag_off" });
    expect(
      await sendReceipt(IDS.tenantA, IDS.tenantA, deps({ flagEnabled: false })),
    ).toBe("flag_off");
    expect(
      await sendFirstReminder(
        IDS.tenantA,
        inv.id,
        deps({ flagEnabled: false }),
      ),
    ).toBe("flag_off");
    const d = await env.tdb
      .admin`select count(*)::int as n from invoice_deliveries where invoice_id = ${inv.id}`;
    expect(d[0]!.n).toBe(0);
    expect(counters()).toEqual({ email: 0, sms: 0, paymentRefunds: 0 });
  });

  it("flag on but OUTBOUND_ENABLED=false (the default gate) -> blocked, link revoked, nothing sent", async () => {
    const inv = await issuedInvoice();
    expect(process.env.OUTBOUND_ENABLED ?? "false").not.toBe("true");
    for (const channel of ["email", "sms"] as const) {
      const r = await sendInvoice(
        ctx.ownerA(),
        inv.id,
        { channel },
        deps({ flagEnabled: true }),
      );
      expect(r.status).toBe("blocked");
    }
    const links = await env.tdb
      .admin`select count(*)::int as n, count(revoked_at)::int as revoked from invoice_links where invoice_id = ${inv.id}`;
    expect(links[0]!.n).toBe(links[0]!.revoked);
    const dl = await env.tdb
      .admin`select gate_decision->>'status' as s from invoice_deliveries where invoice_id = ${inv.id}`;
    expect(dl.length).toBe(2);
    expect(dl.every((x) => x.s === "blocked")).toBe(true);
    expect(counters()).toEqual({ email: 0, sms: 0, paymentRefunds: 0 });
  });

  it("a draft invoice cannot be sent (CONFLICT), and no provider is called", async () => {
    const { quoteId, accept } = await acceptedQuote();
    await accept();
    const [d] = await invoicesFor(quoteId);
    await expect(
      sendInvoice(
        ctx.ownerA(),
        d!.id as string,
        { channel: "email" },
        deps({ flagEnabled: true, gate: GATE_OPEN }),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(counters()).toEqual({ email: 0, sms: 0, paymentRefunds: 0 });
  });

  it("another tenant cannot send tenant A's invoice, a system role cannot send, a bad channel is rejected", async () => {
    const inv = await issuedInvoice();
    await expect(
      sendInvoice(
        ctx.ownerB(),
        inv.id,
        { channel: "email" },
        deps({ flagEnabled: true, gate: GATE_OPEN }),
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      sendInvoice(
        { tenantId: IDS.tenantA, role: "system" },
        inv.id,
        { channel: "email" },
        deps({ flagEnabled: true, gate: GATE_OPEN }),
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      sendInvoice(
        ctx.ownerA(),
        inv.id,
        { channel: "fax" as never },
        deps({ flagEnabled: true }),
      ),
    ).rejects.toThrow();
    expect(counters()).toEqual({ email: 0, sms: 0, paymentRefunds: 0 });
  });

  it("control: with the flag on and the gate explicitly open, the fake email DOES count (proves the counters work)", async () => {
    const inv = await issuedInvoice();
    // Uses quoteMail (same fake that already sent the quote) so provider message ids stay unique per tenant.
    const before = quoteMail.sent.length;
    const r = await sendInvoice(
      ctx.ownerA(),
      inv.id,
      { channel: "email" },
      deps({ flagEnabled: true, gate: GATE_OPEN, emailProvider: quoteMail }),
    );
    expect(r.status).toBe("sent");
    expect(quoteMail.sent.length).toBe(before + 1);
    expect(invMail.sent).toHaveLength(0);
  });
});
