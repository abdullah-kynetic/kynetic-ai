// SPEC-T-01: geocoder behind a provider interface. Only the stub exists; staff still enter the
// coordinates that count. The stub never touches the network.
export type GeocodeSuggestion = { lat: number; lng: number; provider: "stub" };

export interface GeocodeProvider {
  suggest(query: string): Promise<GeocodeSuggestion>;
}

export class StubGeocodeProvider implements GeocodeProvider {
  /** Deterministic point inside the contiguous US box, derived from the query text. */
  async suggest(query: string): Promise<GeocodeSuggestion> {
    let h = 2166136261;
    for (const ch of query.trim().toLowerCase())
      h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
    const lat = 25 + ((h & 0xffff) / 0xffff) * 24;
    const lng = -124 + (((h >>> 16) & 0xffff) / 0xffff) * 57;
    return {
      lat: Math.round(lat * 1e6) / 1e6,
      lng: Math.round(lng * 1e6) / 1e6,
      provider: "stub",
    };
  }
}

export function getGeocodeProvider(): GeocodeProvider {
  return new StubGeocodeProvider();
}
