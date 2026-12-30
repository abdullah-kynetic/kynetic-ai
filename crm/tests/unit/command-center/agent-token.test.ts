import { describe, expect, it } from "vitest";
import {
  generateAgentToken,
  parseAgentToken,
} from "@/server/command-center/agent-auth";
import { fromFlatCreate, fromFlatUpdate } from "@/server/command-center/flat";
import { parseAdminKey, parseServiceToken } from "@/server/service-auth/token";
import { isMachinePath } from "@/server/security/origin";

describe("agent token format", () => {
  it("round-trips, and only the hash of the secret is derivable from the stored value", () => {
    const t = generateAgentToken();
    expect(t.token).toMatch(/^kcc_[0-9a-f]{16}_[0-9a-f]{64}$/);
    const parsed = parseAgentToken(t.token);
    expect(parsed).toEqual({ prefix: t.prefix, keyHash: t.keyHash });
    expect(t.token).not.toContain(t.keyHash);
  });

  it("is never mistaken for a client token or an admin key, and the reverse", () => {
    const t = generateAgentToken();
    expect(parseServiceToken(t.token)).toBeNull();
    expect(parseAdminKey(t.token)).toBeNull();
    const fake = `kad_${"a".repeat(16)}_${"b".repeat(64)}`;
    expect(parseAgentToken(fake)).toBeNull();
    expect(
      parseAgentToken(`kst_${"a".repeat(16)}_${"b".repeat(64)}`),
    ).toBeNull();
  });

  it("rejects malformed tokens", () => {
    for (const bad of [
      "",
      "kcc_",
      `kcc_${"g".repeat(16)}_${"b".repeat(64)}`,
      `kcc_${"a".repeat(15)}_${"b".repeat(64)}`,
      `kcc_${"a".repeat(16)}_${"b".repeat(63)}`,
    ])
      expect(parseAgentToken(bad)).toBeNull();
  });

  it("two tokens never collide", () => {
    expect(generateAgentToken().token).not.toBe(generateAgentToken().token);
  });
});

describe("agent API origin rule", () => {
  it("the bearer API is a machine path, so a missing Origin header does not block it", () => {
    expect(isMachinePath("/api/command-center/tasks")).toBe(true);
    expect(isMachinePath("/api/command-center/tasks/abc/complete")).toBe(true);
  });
});

describe("MCP flat input", () => {
  it("maps ownerAgent and a link to the nested shape", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    expect(
      fromFlatCreate({
        title: "Call back",
        ownerAgent: "Scout",
        linkKind: "lead",
        linkId: id,
        linkLabel: "Jo",
      }),
    ).toEqual({
      title: "Call back",
      owner: { kind: "agent", agent: "Scout" },
      link: { kind: "lead", id, label: "Jo" },
    });
    expect(fromFlatUpdate({ ownerAgent: "" })).toEqual({
      owner: { kind: "me" },
    });
  });

  it("refuses a half-given link and unknown fields", () => {
    expect(() => fromFlatCreate({ title: "x", linkKind: "lead" })).toThrow();
    expect(() => fromFlatCreate({ title: "x", secret: 1 })).toThrow();
  });
});
