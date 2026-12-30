import { describe, expect, it } from 'vitest';
import { classifyDistance, distanceMiles, EARTH_RADIUS_MILES } from '@/server/territory';

// Offline, synthetic points only. KOS-152.
const settings = { radiusMiles: 60, borderlineMarginMiles: 5 };
const BASE = { lat: 33, lng: -97 };
const MILE_PER_DEG_LAT = (Math.PI * EARTH_RADIUS_MILES) / 180;
const north = (miles: number) => ({
  lat: BASE.lat + miles / MILE_PER_DEG_LAT,
  lng: BASE.lng
});

describe('territory geo: documented rule on synthetic remodelers', () => {
  it('closer than the limit conflicts, well outside is clear', () => {
    expect(classifyDistance(distanceMiles(BASE, north(20)), settings)).toBe('conflict');
    expect(classifyDistance(distanceMiles(BASE, north(54)), settings)).toBe('conflict');
    expect(classifyDistance(distanceMiles(BASE, north(120)), settings)).toBe('clear');
    expect(classifyDistance(distanceMiles(BASE, north(66)), settings)).toBe('clear');
  });

  it('boundary distances: 55 and 65 are borderline, just inside/outside are not', () => {
    expect(classifyDistance(distanceMiles(BASE, north(54.9)), settings)).toBe('conflict');
    expect(classifyDistance(distanceMiles(BASE, north(55.1)), settings)).toBe('borderline');
    expect(classifyDistance(distanceMiles(BASE, north(64.9)), settings)).toBe('borderline');
    expect(classifyDistance(distanceMiles(BASE, north(65.1)), settings)).toBe('clear');
  });

  it('north offset helper is accurate to 0.001 mi', () => {
    expect(distanceMiles(BASE, north(60))).toBeCloseTo(60, 3);
  });

  it('wider margin and zero radius behave consistently', () => {
    expect(classifyDistance(0, { radiusMiles: 0, borderlineMarginMiles: 0 })).toBe('borderline');
    expect(classifyDistance(0.01, { radiusMiles: 0, borderlineMarginMiles: 0 })).toBe('clear');
    expect(classifyDistance(0, settings)).toBe('conflict');
    expect(classifyDistance(30, { radiusMiles: 60, borderlineMarginMiles: 30 })).toBe('borderline');
    expect(classifyDistance(29.99, { radiusMiles: 60, borderlineMarginMiles: 30 })).toBe(
      'conflict'
    );
  });

  it('distance is symmetric, zero for identical points, and handles antipodes and the date line', () => {
    const a = { lat: 10, lng: 20 };
    const b = { lat: -35, lng: 140 };
    expect(distanceMiles(a, b)).toBeCloseTo(distanceMiles(b, a), 9);
    expect(distanceMiles(a, a)).toBe(0);
    expect(distanceMiles({ lat: 0, lng: 0 }, { lat: 0, lng: 180 })).toBeCloseTo(
      Math.PI * EARTH_RADIUS_MILES,
      6
    );
    expect(distanceMiles({ lat: 0, lng: 179.9 }, { lat: 0, lng: -179.9 })).toBeCloseTo(
      (0.2 * Math.PI * EARTH_RADIUS_MILES) / 180,
      6
    );
    expect(distanceMiles({ lat: 90, lng: 0 }, { lat: -90, lng: 0 })).toBeCloseTo(
      Math.PI * EARTH_RADIUS_MILES,
      6
    );
  });

  describe('invalid coordinates (current behavior, documented)', () => {
    it('NaN and Infinity coordinates give NaN distance rather than throwing', () => {
      expect(distanceMiles({ lat: NaN, lng: 0 }, BASE)).toBeNaN();
      expect(distanceMiles({ lat: 0, lng: Infinity }, BASE)).toBeNaN();
      expect(distanceMiles({ lat: Infinity, lng: 0 }, BASE)).toBeNaN();
    });

    it('DEFECT D-1: classifyDistance(NaN) returns "clear", so an invalid coordinate would not block a claim in the preview mirror', () => {
      const band = classifyDistance(distanceMiles({ lat: NaN, lng: 0 }, BASE), settings);
      expect(band).toBe('clear'); // documents current behavior; expected by spec: reject
    });

    it('DEFECT D-2: out-of-range lat/lng (e.g. lat 91) is not rejected by distanceMiles', () => {
      const d = distanceMiles({ lat: 91, lng: 0 }, BASE);
      expect(Number.isFinite(d)).toBe(true);
    });

    it('negative distance classifies as conflict', () => {
      expect(classifyDistance(-1, settings)).toBe('conflict');
    });
  });
});
