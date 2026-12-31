import { distanceMiles } from '@/server/rank-grid/grid';
import {
  RANK_BANDS,
  rankBand,
  type PointStatus,
  type RankBand,
  type RankGridStats
} from '@/server/rank-grid/stats';

// SPEC-SEO addendum. One coloured cell per search point with its rank written inside, a legend and the
// numbers. Plain SVG, no map tiles and no outside request. Sample data is labelled twice: a banner and the
// accessible name. A rank is where the business shows in Google Maps from that spot; it says nothing about
// calls or revenue and the screen never converts it into either.

export type HeatmapPoint = {
  index: number;
  lat: number;
  lng: number;
  rank: number | null;
  status: PointStatus;
};

const SIZE = 360;
const PAD = 18;

type Cell = { x: number; y: number; point: HeatmapPoint };

/** Projects points into the square drawing area and finds the gap between neighbours. */
export function layoutCells(points: HeatmapPoint[], center: { lat: number; lng: number }) {
  if (!points.length) return { cells: [] as Cell[], spacing: 0 };
  const kx = Math.cos((center.lat * Math.PI) / 180);
  const raw = points.map((p) => ({
    x: (p.lng - center.lng) * kx,
    y: -(p.lat - center.lat),
    point: p
  }));
  const minX = Math.min(...raw.map((r) => r.x));
  const maxX = Math.max(...raw.map((r) => r.x));
  const minY = Math.min(...raw.map((r) => r.y));
  const maxY = Math.max(...raw.map((r) => r.y));
  const span = Math.max(maxX - minX, maxY - minY) || 1;
  // Leave room for the cell half-size on every side.
  let spacingRaw = Infinity;
  for (let i = 0; i < raw.length; i++)
    for (let j = i + 1; j < raw.length; j++) {
      const d = Math.hypot(raw[i]!.x - raw[j]!.x, raw[i]!.y - raw[j]!.y);
      if (d > 0 && d < spacingRaw) spacingRaw = d;
    }
  if (!Number.isFinite(spacingRaw)) spacingRaw = span;
  const usable = SIZE - 2 * PAD;
  const scale = usable / (span + spacingRaw);
  const ox = (SIZE - (maxX - minX) * scale) / 2 - minX * scale;
  const oy = (SIZE - (maxY - minY) * scale) / 2 - minY * scale;
  return {
    cells: raw.map((r) => ({ x: r.x * scale + ox, y: r.y * scale + oy, point: r.point })),
    spacing: spacingRaw * scale
  };
}

const hexPath = (cx: number, cy: number, r: number) =>
  Array.from({ length: 6 }, (_, k) => {
    const a = (Math.PI / 180) * (60 * k - 30);
    return `${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`;
  }).join(' ');

const cellText = (p: HeatmapPoint) =>
  p.status === 'incomplete' ? '?' : p.rank === null ? '\u2013' : String(p.rank);
const cellWords = (p: HeatmapPoint) =>
  p.status === 'incomplete' ? 'not checked' : p.rank === null ? 'not found' : `rank ${p.rank}`;

export function RankGridLegend() {
  const bands = Object.keys(RANK_BANDS) as RankBand[];
  return (
    <ul className='flex flex-wrap gap-x-4 gap-y-2 text-sm' aria-label='Colour key'>
      {bands.map((b) => (
        <li key={b} className='flex items-center gap-2'>
          <span
            aria-hidden='true'
            className='inline-block size-4 rounded-sm border border-black/10'
            style={{ background: RANK_BANDS[b].fill }}
          />
          {RANK_BANDS[b].label}
        </li>
      ))}
    </ul>
  );
}

export function RankGridHeatmap({
  points,
  shape,
  center,
  keyword,
  isSample,
  stats,
  depth
}: {
  points: HeatmapPoint[];
  shape: 'hex' | 'square' | 'custom';
  center: { lat: number; lng: number };
  keyword: string;
  isSample: boolean;
  stats: RankGridStats;
  depth: number;
}) {
  const { cells, spacing } = layoutCells(points, center);
  const half = spacing / 2;
  const fontSize = Math.max(9, Math.min(20, spacing * 0.42));
  const label = `${isSample ? 'Sample data. ' : ''}Rank map for ${keyword}: ${points.length} points, ${stats.found} found, average rank ${stats.averageRank ?? 'none'}.`;
  const farthest = points.length ? Math.max(...points.map((p) => distanceMiles(center, p))) : 0;
  return (
    <figure className='space-y-3'>
      <svg
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        role='img'
        aria-label={label}
        className='mx-auto block h-auto w-full max-w-[560px] rounded-lg border bg-muted/30'
      >
        {isSample && (
          <text
            x={SIZE / 2}
            y={12}
            textAnchor='middle'
            fontSize='10'
            fill='#7a6f68'
            fontWeight='600'
          >
            SAMPLE DATA
          </text>
        )}
        {cells.map(({ x, y, point }) => {
          const band = RANK_BANDS[rankBand(point)];
          return (
            <g key={point.index} data-point={point.index} data-band={rankBand(point)}>
              <title>{`Point ${point.index + 1}: ${cellWords(point)}`}</title>
              {shape === 'hex' ? (
                <polygon
                  points={hexPath(x, y, spacing / Math.sqrt(3))}
                  fill={band.fill}
                  stroke='#fff'
                  strokeWidth='1'
                />
              ) : shape === 'square' ? (
                <rect
                  x={x - half}
                  y={y - half}
                  width={spacing}
                  height={spacing}
                  fill={band.fill}
                  stroke='#fff'
                  strokeWidth='1'
                />
              ) : (
                <circle
                  cx={x}
                  cy={y}
                  r={Math.max(4, half * 0.92)}
                  fill={band.fill}
                  stroke='#fff'
                  strokeWidth='1'
                />
              )}
              <text
                x={x}
                y={y}
                textAnchor='middle'
                dominantBaseline='central'
                fontSize={fontSize}
                fontWeight='700'
                fill={band.ink}
              >
                {cellText(point)}
              </text>
            </g>
          );
        })}
      </svg>
      <figcaption className='space-y-2'>
        <RankGridLegend />
        <p className='text-sm text-muted-foreground'>
          Each cell is one search spot, about {farthest.toFixed(1)} miles out at the farthest. The
          number is where the business shows in Google Maps when searching &ldquo;{keyword}&rdquo;
          from that spot. A dash means it was not found in the top {depth}.
        </p>
      </figcaption>
    </figure>
  );
}

export function RankGridStatsRow({ stats }: { stats: RankGridStats }) {
  const item = (label: string, value: string) => (
    <div className='rounded-lg border p-3'>
      <dt className='text-xs text-muted-foreground'>{label}</dt>
      <dd className='text-xl font-semibold'>{value}</dd>
    </div>
  );
  return (
    <dl className='grid grid-cols-2 gap-2 sm:grid-cols-4'>
      {item('Average rank', stats.averageRank === null ? 'Not found' : String(stats.averageRank))}
      {item('In the top 3', `${stats.top3Percent}%`)}
      {item('In the top 10', `${stats.top10Percent}%`)}
      {item('Found at', `${stats.found} of ${stats.checked} spots`)}
    </dl>
  );
}
