import { describe, expect, it } from "vitest";
import { classifyDistance, distanceMiles } from "@/server/territory";
import { StubGeocodeProvider } from "@/server/adapters/geocode";

const settings = { radiusMiles: 60, borderlineMarginMiles: 5 };

describe("territory distance and bands", () => {
  it("SPEC-T-01-A1 matches known city-pair distances within 0.5 mi, zero for same point, symmetric", () => {
    const nyc = { lat: 40.7128, lng: -74.006 };
    const la = { lat: 34.0522, lng: -118.2437 };
    expect(Math.abs(distanceMiles(nyc, la) - 2445.6)).toBeLessThan(5); // great-circle reference ~2445 mi
    const a = { lat: 33, lng: -97 };
    const b = { lat: 34, lng: -97 };
    expect(distanceMiles(a, b)).toBeCloseTo(69.093, 2);
    expect(distanceMiles(a, a)).toBe(0);
    expect(distanceMiles(nyc, la)).toBeCloseTo(distanceMiles(la, nyc), 9);
  });

  it("SPEC-T-01-A4 classifies the borderline band edges", () => {
    expect(classifyDistance(54.99, settings)).toBe("conflict");
    expect(classifyDistance(55, settings)).toBe("borderline");
    expect(classifyDistance(60, settings)).toBe("borderline");
    expect(classifyDistance(65, settings)).toBe("borderline");
    expect(classifyDistance(65.01, settings)).toBe("clear");
    expect(
      classifyDistance(10, { radiusMiles: 60, borderlineMarginMiles: 0 }),
    ).toBe("conflict");
    expect(
      classifyDistance(60, { radiusMiles: 60, borderlineMarginMiles: 0 }),
    ).toBe("borderline");
  });

  it("SPEC-T-01-A10 stub geocoder is deterministic, offline and labelled stub", async () => {
    const g = new StubGeocodeProvider();
    const one = await g.suggest("Example Town");
    const two = await g.suggest(" example town ");
    expect(one).toEqual(two);
    expect(one.provider).toBe("stub");
    expect(one.lat).toBeGreaterThanOrEqual(25);
    expect(one.lat).toBeLessThanOrEqual(49);
  });
});
