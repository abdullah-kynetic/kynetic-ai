export { distanceMiles, classifyDistance, EARTH_RADIUS_MILES } from "./geo";
export type { Coordinates, TerritoryBand } from "./geo";
export {
  claimTerritory,
  ruleOnTerritory,
  releaseTerritory,
  listTerritories,
  getTerritorySettings,
  saveTerritorySettings,
} from "./service";
export type { ClaimResult, TerritoryRow } from "./service";
