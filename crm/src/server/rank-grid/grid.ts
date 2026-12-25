// SPEC-SEO addendum: search-point layout for a local rank grid. Pure maths, no network, no database.
//
// The default layout is a radial hexagonal lattice: one centre point, then rings of 6, 12, 18 ... points, so
// every inner point has six equal-distance neighbours and no point sits in a far square corner. This is the
// idea used by legends-geogrid (https://github.com/avalonreset/legends-geogrid, MIT licence, Copyright (c)
// its authors). The code below is our own TypeScript and copies none of that project's code.
// A square layout is kept as an option.

export type GridShape = 'hex' | 'square' | 'custom';

/** Hex lattices have 1 + 3n(n+1) points: 7, 19, 37, 61, 91 for n = 1..5. */
export const HEX_POINT_COUNTS = [7, 19, 37, 61, 91] as const;
/** Square layouts are odd-sided so the business sits at the centre: 3x3, 5x5, 7x7, 9x9. */
export const SQUARE_POINT_COUNTS = [9, 25, 49, 81] as const;
export const MIN_RADIUS_MILES = 0.25;
export const MAX_RADIUS_MILES = 50;
/** Most points one run may hold (also the database limit). */
export const MAX_GRID_POINTS = 200;

export type LatLng = { lat: number; lng: number };

export type GridSettings = {
  shape: 'hex' | 'square';
  pointCount: number;
  /** Hex: centre to the outer corner points. Square: centre to the middle of each edge. */
  radiusMiles: number;
  center: LatLng;
};

export type GridPoint = {
  index: number;
  lat: number;
  lng: number;
  /** 0 for the centre point, 1 for the first ring, and so on. */
  ring: number;
  eastMiles: number;
  northMiles: number;
};

const EARTH_RADIUS_MILES = 3958.8;
const toRad = (d: number) => (d * Math.PI) / 180;
const toDeg = (r: number) => (r * 180) / Math.PI;
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

export function isValidPointCount(shape: 'hex' | 'square', count: number): boolean {
  return (shape === 'hex' ? HEX_POINT_COUNTS : SQUARE_POINT_COUNTS).some((c) => c === count);
}

export function validateGridSettings(s: GridSettings): void {
  if (s.shape !== 'hex' && s.shape !== 'square')
    throw new Error('Grid shape must be hex or square.');
  if (!isValidPointCount(s.shape, s.pointCount))
    throw new Error(
      `A ${s.shape} grid has ${(s.shape === 'hex' ? HEX_POINT_COUNTS : SQUARE_POINT_COUNTS).join(', ')} points.`
    );
  if (
    !Number.isFinite(s.radiusMiles) ||
    s.radiusMiles < MIN_RADIUS_MILES ||
    s.radiusMiles > MAX_RADIUS_MILES
  )
    throw new Error(`Radius must be between ${MIN_RADIUS_MILES} and ${MAX_RADIUS_MILES} miles.`);
  if (!Number.isFinite(s.center.lat) || Math.abs(s.center.lat) > 85)
    throw new Error('Centre latitude is out of range.');
  if (!Number.isFinite(s.center.lng) || Math.abs(s.center.lng) > 180)
    throw new Error('Centre longitude is out of range.');
}

/** Distance in miles between two points on the earth (haversine). */
export function distanceMiles(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_MILES * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Moves a point east and north by a distance in miles. Fine for the few miles a grid covers. */
export function offsetMiles(center: LatLng, eastMiles: number, northMiles: number): LatLng {
  const lat = center.lat + toDeg(northMiles / EARTH_RADIUS_MILES);
  const lng = center.lng + toDeg(eastMiles / (EARTH_RADIUS_MILES * Math.cos(toRad(center.lat))));
  return { lat: round6(lat), lng: round6(lng) };
}

/** Miles between neighbouring points. */
export function gridSpacingMiles(
  shape: 'hex' | 'square',
  pointCount: number,
  radiusMiles: number
): number {
  if (shape === 'hex') {
    const n = HEX_POINT_COUNTS.findIndex((c) => c === pointCount) + 1;
    return radiusMiles / n;
  }
  const side = Math.round(Math.sqrt(pointCount));
  return (2 * radiusMiles) / (side - 1);
}

function hexOffsets(pointCount: number, spacing: number) {
  const n = HEX_POINT_COUNTS.findIndex((c) => c === pointCount) + 1;
  const out: { east: number; north: number; ring: number; angle: number }[] = [];
  for (let q = -n; q <= n; q++)
    for (let r = Math.max(-n, -q - n); r <= Math.min(n, -q + n); r++) {
      const east = spacing * (q + r / 2);
      const north = spacing * ((r * Math.sqrt(3)) / 2);
      const ring = Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
      // Angle measured clockwise from north, so each ring reads in a fixed order.
      const angle = ring === 0 ? 0 : (Math.atan2(east, north) + 2 * Math.PI) % (2 * Math.PI);
      out.push({ east, north, ring, angle });
    }
  return out.toSorted((a, b) => a.ring - b.ring || a.angle - b.angle);
}

function squareOffsets(pointCount: number, spacing: number) {
  const side = Math.round(Math.sqrt(pointCount));
  const half = (side - 1) / 2;
  const out: { east: number; north: number; ring: number }[] = [];
  for (let row = 0; row < side; row++)
    for (let col = 0; col < side; col++) {
      const x = col - half;
      const y = half - row;
      out.push({ east: x * spacing, north: y * spacing, ring: Math.max(Math.abs(x), Math.abs(y)) });
    }
  return out;
}

/** The search points for one grid, centre first for hex, north-west to south-east for square. */
export function generateGrid(settings: GridSettings): GridPoint[] {
  validateGridSettings(settings);
  const spacing = gridSpacingMiles(settings.shape, settings.pointCount, settings.radiusMiles);
  const offsets =
    settings.shape === 'hex'
      ? hexOffsets(settings.pointCount, spacing)
      : squareOffsets(settings.pointCount, spacing);
  return offsets.map((o, index) => {
    const p = offsetMiles(settings.center, o.east, o.north);
    return {
      index,
      lat: p.lat,
      lng: p.lng,
      ring: o.ring,
      eastMiles: Math.round(o.east * 1e4) / 1e4,
      northMiles: Math.round(o.north * 1e4) / 1e4
    };
  });
}
