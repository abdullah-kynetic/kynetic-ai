import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "@/server/db/client";
import {
  createNote,
  deleteNote,
  listNotes,
  listTeammates,
  updateNote,
} from "@/server/notes";
import {
  ctx,
  IDS,
  seedTwoTenants,
  type SeededTenant,
} from "../helpers/fixtures";
import { createTestDatabase, type TestDatabase } from "../helpers/db";
import { blockNetwork } from "../helpers/offline";

// KOS-184: synthetic notes, two tenants, tenant roles (owner, staff) and Kynetic roles (admin via
// view-as, va). The notes model has no internal/client visibility flag; see the review doc.
blockNetwork();

let tdb: TestDatabase;
let opts: { db: Db; enqueueEmail: () => Promise<undefined> };
let a: SeededTenant;
let b: SeededTenant;

const HOSTILE =
  '<p>Quote <b>ok</b><script>fetch("https://evil.test")</script><img src=x onerror=1></p>';

beforeAll(async () => {
  tdb = await createTestDatabase();
  ({ a, b } = await seedTwoTenants(tdb.admin));
  opts = { db: createDb(tdb.app), enqueueEmail: async () => undefined };
  for (const t of [IDS.tenantA, IDS.tenantB]) {
    await tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled, level)
      values (${t}, 'crm', true, 'lite')
      on conflict (tenant_id, module_key) do update set enabled = true`;
  }
});
afterAll(async () => {
  await tdb?.drop();
});

const bOwner = ctx.ownerB;
const vaIn = (tenantId: string) => ({
  tenantId,
  userId: IDS.va,
  role: "va" as const,
  impersonatorId: IDS.va,
  readOnly: true,
});

describe("hostile markup is stored and shown as harmless text", () => {
  it("the stored row and the view hold no script, handler or image", async () => {
    const n = await createNote(
      ctx.ownerA(),
      { contactId: a.contactId, html: HOSTILE },
      opts,
    );
    for (const s of [
      n.html,
      ...(await listNotes(ctx.staffA(), { contactId: a.contactId }, opts)).map(
        (x) => x.html,
      ),
    ]) {
      expect(s).not.toMatch(/<(script|img)|onerror|evil\.test/);
    }
    const [row] =
      await tdb.admin`select body_text, body_json from notes where id = ${n.id}`;
    expect(JSON.stringify(row.body_json)).not.toMatch(/script|onerror|<img/);
    expect(row.body_text).not.toMatch(/[<>]/);
  });

  it("a row written by another path is cleaned on read for every role", async () => {
    const [r] =
      await tdb.admin`insert into notes (tenant_id, body_text, body_json, contact_id)
      values (${IDS.tenantA}, 'x', ${tdb.admin.json({ html: '<p onclick="x()">hi</p><iframe src="https://evil.test"></iframe>' })}, ${a.contactId})
      returning id`;
    for (const c of [
      ctx.ownerA(),
      ctx.staffA(),
      ctx.adminViewingA(),
      vaIn(IDS.tenantA),
    ]) {
      const got = (await listNotes(c, { contactId: a.contactId }, opts)).find(
        (x) => x.id === r.id,
      );
      expect(got?.html).toBe("<p>hi</p>");
    }
  });
});

describe("two tenants: a note in one tenant is invisible in the other, for every role", () => {
  let secretB: string;
  beforeAll(async () => {
    secretB = (
      await createNote(
        bOwner(),
        { contactId: b.contactId, html: "<p>B internal secret</p>" },
        opts,
      )
    ).id;
  });

  it("tenant A owner and staff cannot list B's notes by B's contact id", async () => {
    for (const c of [ctx.ownerA(), ctx.staffA()]) {
      expect(await listNotes(c, { contactId: b.contactId }, opts)).toEqual([]);
    }
  });

  it("a Kynetic admin or VA scoped to tenant A cannot see B's notes either", async () => {
    for (const c of [ctx.adminViewingA(), vaIn(IDS.tenantA)]) {
      expect(await listNotes(c, { contactId: b.contactId }, opts)).toEqual([]);
    }
  });

  it("no role in A can edit or delete B's note", async () => {
    for (const c of [ctx.ownerA(), ctx.staffA(), ctx.adminViewingA()]) {
      await expect(
        updateNote(c, secretB, { pinned: true }, opts),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(deleteNote(c, secretB, opts)).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
    }
    const [row] =
      await tdb.admin`select pinned, deleted_at from notes where id = ${secretB}`;
    expect(row).toMatchObject({ pinned: false, deleted_at: null });
  });

  it("the other direction holds too: B cannot see A's notes", async () => {
    await createNote(
      ctx.ownerA(),
      { contactId: a.contactId, html: "<p>A secret</p>" },
      opts,
    );
    expect(await listNotes(bOwner(), { contactId: a.contactId }, opts)).toEqual(
      [],
    );
  });

  it("teammate lists never leak the other tenant", async () => {
    const ids = (await listTeammates(ctx.staffA(), opts)).map((t) => t.id);
    expect(ids).not.toContain(IDS.ownerB);
    expect((await listTeammates(bOwner(), opts)).map((t) => t.id)).toEqual([
      IDS.ownerB,
    ]);
  });

  it("a mention naming B’s user, written by A, produces no mention row and no notification", async () => {
    const n = await createNote(
      ctx.ownerA(),
      {
        contactId: a.contactId,
        html: `<p><span data-mention="${IDS.ownerB}" class="mention">@B</span> psst</p>`,
      },
      opts,
    );
    expect(n.html).not.toContain("data-mention");
    expect(
      await tdb.admin`select 1 from note_mentions where note_id = ${n.id}`,
    ).toHaveLength(0);
    expect(
      await tdb.admin`select 1 from notifications where user_id = ${IDS.ownerB}`,
    ).toHaveLength(0);
  });
});

describe("roles inside one tenant", () => {
  it("staff reads every note on the contact, edits only their own, pins any", async () => {
    const owners = await createNote(
      ctx.ownerA(),
      { contactId: a.contactId, html: "<p>owner note</p>" },
      opts,
    );
    expect(
      (await listNotes(ctx.staffA(), { contactId: a.contactId }, opts)).some(
        (n) => n.id === owners.id,
      ),
    ).toBe(true);
    await expect(
      updateNote(ctx.staffA(), owners.id, { html: "<p>x</p>" }, opts),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      updateNote(ctx.staffA(), owners.id, { pinned: true }, opts),
    ).resolves.toMatchObject({ pinned: true });
  });

  it("a read-only view-as session reads but cannot write", async () => {
    const own = await createNote(
      ctx.ownerA(),
      { contactId: a.contactId, html: "<p>ro</p>" },
      opts,
    );
    const ro = { ...ctx.adminViewingA(), readOnly: true };
    expect(
      (await listNotes(ro, { contactId: a.contactId }, opts)).some(
        (n) => n.id === own.id,
      ),
    ).toBe(true);
    await expect(
      createNote(ro, { contactId: a.contactId, html: "<p>w</p>" }, opts),
    ).rejects.toThrow();
    await expect(
      updateNote(ro, own.id, { html: "<p>w</p>" }, opts),
    ).rejects.toThrow();
    await expect(deleteNote(ro, own.id, opts)).rejects.toThrow();
  });

  it("the author id comes from the session, never from input", async () => {
    const n = await createNote(
      ctx.staffA(),
      { contactId: a.contactId, html: "<p>mine</p>" },
      opts,
    );
    expect(n.author?.id).toBe(IDS.staffA);
    await expect(
      createNote(
        ctx.staffA(),
        {
          contactId: a.contactId,
          html: "<p>x</p>",
          authorId: IDS.ownerA,
        } as never,
        opts,
      ),
    ).rejects.toThrow();
  });

  it("input cannot choose a visibility or tenant", async () => {
    for (const extra of [
      { visibility: "internal" },
      { tenantId: IDS.tenantB },
    ]) {
      await expect(
        createNote(
          ctx.ownerA(),
          { contactId: a.contactId, html: "<p>x</p>", ...extra } as never,
          opts,
        ),
      ).rejects.toThrow();
    }
  });
});
