import { describe, expect, it } from "vitest";
import {
  MIN_TEXT_CONTRAST,
  checkPrimaryColor,
  onPrimary,
} from "@/lib/branding/color";

describe("booking page button text", () => {
  it("SPEC-2-02-A12 keeps 4.5:1 for any valid tenant primary color", () => {
    const colors = [
      "#d9662a",
      "#281f1c",
      "#ffffff",
      "#000000",
      "#808080",
      "#ffff00",
      "#0000ff",
      "#767676",
    ];
    for (let i = 0; i < 200; i++)
      colors.push(
        `#${((i * 2654435761) >>> 8).toString(16).padStart(6, "0").slice(-6)}`,
      );
    // Stored tenant colors are the ones that pass the branding check (F-39); only those are valid.
    const valid = colors.filter((hex) => checkPrimaryColor(hex)?.ok);
    expect(valid.length).toBeGreaterThan(10);
    for (const hex of valid) {
      const { ratio } = onPrimary(hex);
      expect(ratio, hex).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    }
  });
});
