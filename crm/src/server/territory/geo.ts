// SPEC-T-01: great-circle distance and the claim classification. The database function is the
// authority; this mirror drives previews and the parity tests.
export const EARTH_RADIUS_MILES = 3958.7613;

export type Coordinates = { lat: number; lng: number };

export function distanceMiles(a: Coordinates, b: Coordinates): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) *
      Math.cos(rad(b.lat)) *
      Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * EARTH_RADIUS_MILES * Math.asin(Math.min(1, Math.sqrt(h)));
}

export type TerritoryBand = "conflict" | "borderline" | "clear";

/** Conflict inside radius - margin, borderline from there to radius + margin inclusive, clear beyond. */
export function classifyDistance(
  miles: number,
  settings: { radiusMiles: number; borderlineMarginMiles: number },
): TerritoryBand {
  if (miles < settings.radiusMiles - settings.borderlineMarginMiles)
    return "conflict";
  if (miles <= settings.radiusMiles + settings.borderlineMarginMiles)
    return "borderline";
  return "clear";
}
