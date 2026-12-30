import { describe, expect, it } from "vitest";
import {
  createNoteSchema,
  listNotesSchema,
  updateNoteSchema,
} from "@/server/notes/schemas";
import {
  mentionedIds,
  noteText,
  sanitizeNoteHtml,
} from "@/server/notes/sanitize";
import { FIELD_LIMITS } from "@/server/validation";
import { blockNetwork, NetworkBlockedError } from "../helpers/offline";

// KOS-184: offline checks that note markup is rendered as harmless text. Synthetic data only.
blockNetwork();

const U1 = "aaaaaaa2-0000-4000-8000-000000000002";
const U2 = "bbbbbbb1-0000-4000-8000-000000000001";
const CONTACT = "33333333-3333-4333-8333-333333333333";

const VECTORS: Array<[string, string]> = [
  ["script tag", '<p>a</p><script>fetch("https://evil.test/x")</script>'],
  ["uppercase script", "<SCRIPT SRC=https://evil.test/x.js></SCRIPT>"],
  ["img onerror", "<img src=x onerror=\"fetch('https://evil.test')\">"],
  ["svg onload", "<svg onload=alert(1)><circle/></svg>"],
  ["iframe", '<iframe src="https://evil.test"></iframe>'],
  ["object/embed", '<object data="x"></object><embed src="x">'],
  ["form", '<form action="https://evil.test"><input name=a></form>'],
  ["style tag", '<style>@import "https://evil.test/x.css"</style>'],
  [
    "meta refresh",
    '<meta http-equiv="refresh" content="0;url=https://evil.test">',
  ],
  ["base tag", '<base href="https://evil.test/">'],
  ["onclick on p", '<p onclick="alert(1)">x</p>'],
  [
    "onmouseover on a",
    '<a href="https://ok.test" onmouseover="alert(1)">x</a>',
  ],
  ["javascript: link", '<a href="javascript:alert(1)">x</a>'],
  ["mixed-case javascript:", '<a href="JaVaScRiPt:alert(1)">x</a>'],
  ["entity-encoded javascript:", '<a href="&#106;avascript:alert(1)">x</a>'],
  ["tab-split javascript:", '<a href="java\tscript:alert(1)">x</a>'],
  ["data: link", '<a href="data:text/html;base64,PHNjcmlwdD4=">x</a>'],
  ["vbscript: link", '<a href="vbscript:msgbox(1)">x</a>'],
  ["protocol-relative link", '<a href="//evil.test/x">x</a>'],
  ["inline style", '<p style="background:url(https://evil.test)">x</p>'],
  ["unclosed tag", '<p><a href="https://ok.test"'],
];

describe("sanitizeNoteHtml renders hostile markup as harmless output", () => {
  it.each(VECTORS)("%s leaves no executable markup", (_name, dirty) => {
    const out = sanitizeNoteHtml(dirty);
    expect(out).not.toMatch(
      /<\s*(script|iframe|object|embed|form|input|style|meta|base|img|svg)/i,
    );
    expect(out).not.toMatch(/\son[a-z]+\s*=/i);
    expect(out).not.toMatch(/(javascript|vbscript|data):/i);
    expect(out).not.toMatch(/\sstyle\s*=/i);
    expect(out).not.toMatch(/href="\/\//);
  });

  it("keeps the visible text of a removed wrapper, drops the script body", () => {
    expect(
      sanitizeNoteHtml("<p>Call <b>Sam</b><script>steal()</script></p>"),
    ).toBe("<p>Call Sam</p>");
  });

  it("turns literal angle brackets in text into entities, not tags", () => {
    const out = sanitizeNoteHtml(
      "<p>1 &lt; 2 &lt;script&gt;alert(1)&lt;/script&gt;</p>",
    );
    expect(out).not.toContain("<script");
    expect(noteText(out)).toBe("1 < 2 <script>alert(1)</script>");
  });

  it("is idempotent: sanitizing the output again changes nothing", () => {
    for (const [, dirty] of VECTORS) {
      const once = sanitizeNoteHtml(dirty);
      expect(sanitizeNoteHtml(once)).toBe(once);
    }
  });

  it("forces rel and target on every kept link, whatever the input said", () => {
    const out = sanitizeNoteHtml(
      '<a href="mailto:a@example.test" rel="opener" target="_self">m</a>',
    );
    expect(out).toBe(
      '<a href="mailto:a@example.test" rel="noopener noreferrer" target="_blank">m</a>',
    );
  });

  it("does no network access while sanitizing", async () => {
    sanitizeNoteHtml('<p>hi</p><img src="https://evil.test/p.gif">');
    await expect(fetch("https://example.test")).rejects.toBeInstanceOf(
      NetworkBlockedError,
    );
  });
});

describe("mentions are limited to the allowed set", () => {
  it("a mention of a user in another tenant is plain text", () => {
    const html = `<p><span data-mention="${U2}" class="mention">@Outsider</span> hi</p>`;
    const out = sanitizeNoteHtml(html, new Set([U1]));
    expect(out).toBe("<p>@Outsider hi</p>");
    expect(mentionedIds(out)).toEqual([]);
  });

  it("mention ids compare case-insensitively and are lowercased on output", () => {
    const out = sanitizeNoteHtml(
      `<span data-mention="${U1.toUpperCase()}">@S</span>`,
      new Set([U1]),
    );
    expect(mentionedIds(out)).toEqual([U1]);
  });

  it("a mention id carrying markup cannot break out of the attribute", () => {
    const out = sanitizeNoteHtml(
      `<span data-mention='${U1}" onmouseover="x()'>@S</span>`,
      new Set([U1]),
    );
    expect(out).not.toMatch(/onmouseover/);
  });
});

describe("noteText", () => {
  it("returns plain text only, with block ends as spaces", () => {
    expect(
      noteText("<p>one</p><ul><li>two</li><li>three</li></ul><p>a<br>b</p>"),
    ).toBe("one two three a b");
  });
  it("is empty for markup-only input", () => {
    expect(noteText(sanitizeNoteHtml("<script>x</script><p> </p>"))).toBe("");
  });
});

describe("note schemas", () => {
  it("create requires exactly one parent", () => {
    expect(createNoteSchema.safeParse({ html: "<p>x</p>" }).success).toBe(
      false,
    );
    expect(
      createNoteSchema.safeParse({
        html: "<p>x</p>",
        contactId: CONTACT,
        dealId: CONTACT,
      }).success,
    ).toBe(false);
    const ok = createNoteSchema.parse({ html: "<p>x</p>", contactId: CONTACT });
    expect(ok.pinned).toBe(false);
  });

  it("rejects unknown keys, so a client cannot smuggle tenantId, authorId or a visibility flag", () => {
    for (const extra of [
      { tenantId: CONTACT },
      { authorId: CONTACT },
      { visibility: "internal" },
      { internal: true },
    ]) {
      expect(
        createNoteSchema.safeParse({
          html: "<p>x</p>",
          contactId: CONTACT,
          ...extra,
        }).success,
      ).toBe(false);
      expect(
        updateNoteSchema.safeParse({ html: "<p>x</p>", ...extra }).success,
      ).toBe(false);
      expect(
        listNotesSchema.safeParse({ contactId: CONTACT, ...extra }).success,
      ).toBe(false);
    }
  });

  it("rejects non-uuid parents and an over-long html body", () => {
    expect(
      createNoteSchema.safeParse({ html: "<p>x</p>", contactId: "nope" })
        .success,
    ).toBe(false);
    expect(
      createNoteSchema.safeParse({
        html: "x".repeat(FIELD_LIMITS.note + 1),
        contactId: CONTACT,
      }).success,
    ).toBe(false);
    expect(
      createNoteSchema.safeParse({
        html: "x".repeat(FIELD_LIMITS.note),
        contactId: CONTACT,
      }).success,
    ).toBe(true);
  });

  it("update needs at least one field; list bounds the limit", () => {
    expect(updateNoteSchema.safeParse({}).success).toBe(false);
    expect(updateNoteSchema.safeParse({ pinned: true }).success).toBe(true);
    expect(
      listNotesSchema.safeParse({ contactId: CONTACT, limit: 0 }).success,
    ).toBe(false);
    expect(
      listNotesSchema.safeParse({
        contactId: CONTACT,
        limit: FIELD_LIMITS.listLimitMax + 1,
      }).success,
    ).toBe(false);
    expect(listNotesSchema.parse({ contactId: CONTACT }).limit).toBe(
      FIELD_LIMITS.listLimitDefault,
    );
  });
});
