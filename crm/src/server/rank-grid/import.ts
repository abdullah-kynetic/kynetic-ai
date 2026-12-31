// SPEC-SEO addendum: read a rank grid result file that a person produced elsewhere (CSV or JSON). This is the
// free path for real data. It never reaches the network. Bad files are rejected with a line or point number.
//
// Accepted shapes:
//   CSV   header row with latitude and longitude columns and a rank column. Optional: keyword, business,
//         center_lat, center_lng, depth.
//   JSON  { keyword, business, depth, center: {lat,lng}, points: [{lat,lng,rank}] } or a bare array of points.
//   legends-geogrid "geogrid-companion/v1" export: read from its public export code
//         (tools/competitive_export.py). Not yet checked against a real export file; see docs/rank-grid.
import { MAX_GRID_POINTS, distanceMiles, type LatLng } from './grid';
import type { PointStatus } from './stats';

export const MAX_IMPORT_BYTES = 1_000_000;

export class RankGridImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RankGridImportError';
  }
}

export type ImportedPoint = { lat: number; lng: number; rank: number | null; status: PointStatus };
export type ImportedGrid = {
  keyword: string | null;
  businessName: string | null;
  center: LatLng | null;
  depth: number | null;
  points: ImportedPoint[];
  /** Search lanes found in a legends-geogrid file, when it holds more than one. */
  lanes?: { id: string; query: string }[];
};

const fail = (m: string): never => {
  throw new RankGridImportError(m);
};

const NOT_FOUND = new Set([
  '',
  'null',
  'none',
  '-',
  '--',
  'n/a',
  'na',
  'nf',
  'not found',
  'notfound',
  'absent',
  'false'
]);
const UNKNOWN = new Set(['?', 'unknown', 'incomplete', 'not checked', 'error']);

/** One rank cell. Empty or "20+" style text means not found in the checked depth. */
export function parseRankCell(
  raw: unknown,
  where: string
): { rank: number | null; status: PointStatus } {
  if (raw === null || raw === undefined) return { rank: null, status: 'not_found' };
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw) || raw < 1 || raw > 100)
      return fail(`${where}: rank must be a whole number from 1 to 100.`);
    return { rank: raw, status: 'ranked' };
  }
  const t = String(raw).trim().toLowerCase();
  if (UNKNOWN.has(t)) return { rank: null, status: 'incomplete' };
  if (NOT_FOUND.has(t) || /^(>|\u2265|>=)\s*\d+\+?$/.test(t) || /^\d+\+$/.test(t))
    return { rank: null, status: 'not_found' };
  if (!/^\d+$/.test(t)) return fail(`${where}: "${String(raw).slice(0, 20)}" is not a rank.`);
  const n = Number(t);
  if (n < 1 || n > 100) return fail(`${where}: rank must be from 1 to 100.`);
  return { rank: n, status: 'ranked' };
}

function parseCoord(raw: unknown, kind: 'lat' | 'lng', where: string): number {
  const n = typeof raw === 'number' ? raw : Number(String(raw ?? '').trim());
  if (!Number.isFinite(n) || String(raw ?? '').trim() === '')
    return fail(
      `${where}: ${kind === 'lat' ? 'latitude' : 'longitude'} is missing or not a number.`
    );
  if (kind === 'lat' ? Math.abs(n) > 90 : Math.abs(n) > 180)
    return fail(`${where}: ${kind === 'lat' ? 'latitude' : 'longitude'} ${n} is out of range.`);
  return n;
}

/** Splits CSV text into rows, handling quotes and doubled quotes. */
function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  if (quoted) fail('The CSV has an opening quote that never closes.');
  row.push(cell);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

const ALIASES = {
  lat: ['lat', 'latitude'],
  lng: ['lng', 'lon', 'long', 'longitude'],
  rank: ['rank', 'position', 'rank_group', 'target_rank', 'rank_absolute']
};
const findCol = (header: string[], names: string[]) => header.findIndex((h) => names.includes(h));

function parseCsv(text: string): ImportedGrid {
  const rows = csvRows(text);
  if (rows.length < 2) return fail('The CSV needs a header row and at least one point.');
  const header = rows[0]!.map((h) => h.trim().toLowerCase().replaceAll(' ', '_'));
  const latI = findCol(header, ALIASES.lat);
  const lngI = findCol(header, ALIASES.lng);
  const rankI = findCol(header, ALIASES.rank);
  if (latI < 0 || lngI < 0 || rankI < 0)
    return fail('The CSV header must have latitude, longitude and rank columns (lat, lng, rank).');
  const first = rows[1]!;
  const opt = (names: string[]) => {
    const i = findCol(header, names);
    return i < 0 ? null : (first[i] ?? '').trim() || null;
  };
  const points = rows.slice(1).map((r, i) => {
    const where = `Row ${i + 2}`;
    return {
      lat: parseCoord(r[latI], 'lat', where),
      lng: parseCoord(r[lngI], 'lng', where),
      ...parseRankCell(r[rankI], where)
    };
  });
  const cLat = opt(['center_lat']);
  const cLng = opt(['center_lng']);
  const depth = opt(['depth']);
  return {
    keyword: opt(['keyword']),
    businessName: opt(['business', 'business_name']),
    center:
      cLat && cLng
        ? { lat: parseCoord(cLat, 'lat', 'center_lat'), lng: parseCoord(cLng, 'lng', 'center_lng') }
        : null,
    depth: depth ? Number(depth) : null,
    points
  };
}

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const pick = (o: Json, names: string[]) => names.map((n) => o[n]).find((v) => v !== undefined);
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

function readCenter(v: unknown): LatLng | null {
  if (!isObj(v)) return null;
  const lat = pick(v, ['lat', 'latitude']);
  const lng = pick(v, ['lng', 'lon', 'longitude']);
  if (lat === undefined || lng === undefined) return null;
  return { lat: parseCoord(lat, 'lat', 'center'), lng: parseCoord(lng, 'lng', 'center') };
}

function parseCompanion(doc: Json, lane?: string): ImportedGrid {
  const lanes = (Array.isArray(doc.lanes) ? doc.lanes : [])
    .filter(isObj)
    .map((l) => ({ id: String(l.lane_id ?? ''), query: String(l.query ?? '') }))
    .filter((l) => l.id);
  if (!lanes.length) return fail('The legends-geogrid file has no search lanes.');
  const chosen = lane ? lanes.find((l) => l.id === lane || l.query === lane) : lanes[0];
  if (!chosen)
    return fail(
      `The legends-geogrid file has no lane "${lane}". Lanes: ${lanes.map((l) => l.query).join(', ')}.`
    );
  const rawPoints = Array.isArray(doc.points) ? doc.points : [];
  const points = rawPoints.map((p, i) => {
    const where = `Point ${i + 1}`;
    if (!isObj(p)) return fail(`${where} is not an object.`);
    const obs = isObj(p.by_lane) ? p.by_lane[chosen.id] : undefined;
    if (!isObj(obs)) return fail(`${where} has no result for lane "${chosen.query}".`);
    const status = String(obs.status ?? '').toLowerCase();
    const rank = obs.target_rank;
    const cell =
      rank === null || rank === undefined
        ? status.includes('incomplete') || status.includes('missing') || status.includes('unknown')
          ? 'incomplete'
          : 'not found'
        : rank;
    return {
      lat: parseCoord(p.lat, 'lat', where),
      lng: parseCoord(p.lng, 'lng', where),
      ...parseRankCell(cell, where)
    };
  });
  const target = isObj(doc.target) ? doc.target : {};
  const business = isObj(doc.business) ? doc.business : {};
  const study = isObj(doc.study) ? doc.study : {};
  return {
    keyword: chosen.query || null,
    businessName: str(business.name) ?? str(target.name),
    center: readCenter(target),
    depth: typeof study.depth === 'number' ? study.depth : null,
    points,
    lanes: lanes.length > 1 ? lanes : undefined
  };
}

function parseJson(text: string, lane?: string): ImportedGrid {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return fail('The file is not valid JSON.');
  }
  if (isObj(doc) && doc.schema === 'geogrid-companion/v1') return parseCompanion(doc, lane);
  const list = Array.isArray(doc) ? doc : isObj(doc) ? doc.points : undefined;
  if (!Array.isArray(list)) return fail('The JSON needs a "points" list (or be a list of points).');
  const points = list.map((p, i) => {
    const where = `Point ${i + 1}`;
    if (!isObj(p)) return fail(`${where} is not an object.`);
    return {
      lat: parseCoord(pick(p, ALIASES.lat), 'lat', where),
      lng: parseCoord(pick(p, ALIASES.lng), 'lng', where),
      ...parseRankCell(pick(p, ALIASES.rank), where)
    };
  });
  const meta: Json = isObj(doc) ? doc : {};
  return {
    keyword: str(meta.keyword),
    businessName: str(meta.business) ?? str(meta.business_name),
    center: readCenter(meta.center),
    depth: typeof meta.depth === 'number' ? meta.depth : null,
    points
  };
}

export function parseGridImport(
  text: string,
  opts: { format?: 'csv' | 'json'; lane?: string } = {}
): ImportedGrid {
  if (typeof text !== 'string' || !text.trim()) return fail('The file is empty.');
  if (text.length > MAX_IMPORT_BYTES) return fail('The file is larger than 1 MB.');
  const trimmed = text.replace(/^\uFEFF/, '').trim();
  const format =
    opts.format ?? (trimmed.startsWith('{') || trimmed.startsWith('[') ? 'json' : 'csv');
  const grid = format === 'json' ? parseJson(trimmed, opts.lane) : parseCsv(trimmed);
  if (!grid.points.length) return fail('The file has no points.');
  if (grid.points.length > MAX_GRID_POINTS)
    return fail(
      `The file has ${grid.points.length} points; the most allowed is ${MAX_GRID_POINTS}.`
    );
  if (grid.depth !== null && (!Number.isInteger(grid.depth) || grid.depth < 1 || grid.depth > 100))
    return fail('Depth must be a whole number from 1 to 100.');
  const over = grid.depth ? grid.points.find((p) => (p.rank ?? 0) > grid.depth!) : undefined;
  if (over) return fail(`A rank of ${over.rank} is deeper than the stated depth of ${grid.depth}.`);
  return grid;
}

/** Centre and radius for an imported grid that did not state them: the mean point and the farthest point. */
export function describeImportedGeometry(g: ImportedGrid): { center: LatLng; radiusMiles: number } {
  const center = g.center ?? {
    lat: g.points.reduce((a, p) => a + p.lat, 0) / g.points.length,
    lng: g.points.reduce((a, p) => a + p.lng, 0) / g.points.length
  };
  const far = Math.max(...g.points.map((p) => distanceMiles(center, p)));
  return { center, radiusMiles: Math.min(100, Math.max(0.1, Math.ceil(far * 100) / 100)) };
}
