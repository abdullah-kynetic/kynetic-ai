import { describe, expect, it } from "vitest";
import * as barrel from "@/server/documents";
import * as service from "@/server/documents/service";
import {
  assertPdfUpload,
  MAX_DOCUMENT_BYTES,
} from "@/server/documents/pdf-file";

const enc = (s: string) => new TextEncoder().encode(s);
const pdf = enc("%PDF-1.7\nsynthetic");
const code = (fn: () => void) => {
  try {
    fn();
  } catch (e) {
    return (e as { code?: string; fields?: unknown }).code;
  }
  return "NO_THROW";
};

describe("documents index barrel", () => {
  it("re-exports exactly the service functions", () => {
    expect(Object.keys(barrel).sort()).toEqual(
      [
        "deleteTenantDocument",
        "getTenantDocumentUrl",
        "listAdminTenantDocuments",
        "listTenantDocuments",
        "replaceTenantDocument",
        "uploadTenantDocument",
      ].sort(),
    );
    for (const k of Object.keys(barrel))
      expect((barrel as Record<string, unknown>)[k]).toBe(
        (service as Record<string, unknown>)[k],
      );
  });
});

describe("assertPdfUpload", () => {
  it("accepts a PDF body with a .pdf name, any case", () => {
    expect(code(() => assertPdfUpload("a.pdf", pdf))).toBe("NO_THROW");
    expect(code(() => assertPdfUpload("A.PDF", pdf))).toBe("NO_THROW");
  });
  it("accepts exactly the size cap and refuses one byte more", () => {
    const at = new Uint8Array(MAX_DOCUMENT_BYTES);
    at.set(enc("%PDF-1.7"));
    expect(code(() => assertPdfUpload("a.pdf", at))).toBe("NO_THROW");
    const over = new Uint8Array(MAX_DOCUMENT_BYTES + 1);
    over.set(enc("%PDF-1.7"));
    expect(code(() => assertPdfUpload("a.pdf", over))).toBe(
      "VALIDATION_FAILED",
    );
  });
  it("refuses empty and too-small bodies (under 8 bytes)", () => {
    expect(code(() => assertPdfUpload("a.pdf", new Uint8Array(0)))).toBe(
      "VALIDATION_FAILED",
    );
    expect(code(() => assertPdfUpload("a.pdf", enc("%PDF-12")))).toBe(
      "VALIDATION_FAILED",
    );
  });
  it.each(["a.txt", "a.exe", "a.pdf.exe", "pdf", "a.pdf ", ""])(
    "refuses file name %j",
    (name) => {
      expect(code(() => assertPdfUpload(name, pdf))).toBe("VALIDATION_FAILED");
    },
  );
  it("refuses a body without the %PDF- signature even with a .pdf name", () => {
    expect(
      code(() => assertPdfUpload("a.pdf", enc("<html>not a pdf</html>"))),
    ).toBe("VALIDATION_FAILED");
    expect(
      code(() => assertPdfUpload("a.pdf", enc(" %PDF-1.7 lead space"))),
    ).toBe("VALIDATION_FAILED");
  });
});
