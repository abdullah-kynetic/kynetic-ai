// Curated before/after room illustrations drawn as SVG. No image model is used.
// The "after" scene is built from the options the visitor picks, so the preview reacts instantly.

export interface Option {
  id: string
  label: string
  color: string
}
export interface RoomDef {
  id: 'kitchen' | 'bathroom'
  label: string
  groups: { key: string; label: string; options: Option[] }[]
}

export const ROOMS: RoomDef[] = [
  {
    id: 'kitchen',
    label: 'Kitchen',
    groups: [
      { key: 'cabinets', label: 'Cabinets', options: [
        { id: 'white', label: 'Warm white', color: '#f3efe8' },
        { id: 'sage', label: 'Sage', color: '#9bb09a' },
        { id: 'navy', label: 'Navy', color: '#2f4260' },
        { id: 'walnut', label: 'Walnut', color: '#6b4a34' },
      ] },
      { key: 'counters', label: 'Countertops', options: [
        { id: 'quartz', label: 'White quartz', color: '#f7f6f3' },
        { id: 'granite', label: 'Dark granite', color: '#3a3b3e' },
        { id: 'butcher', label: 'Butcher block', color: '#b88a5a' },
      ] },
      { key: 'backsplash', label: 'Backsplash', options: [
        { id: 'subway', label: 'White subway', color: '#ffffff' },
        { id: 'green', label: 'Green zellige', color: '#6f8f7a' },
        { id: 'slate', label: 'Slate', color: '#5a6068' },
      ] },
      { key: 'floor', label: 'Flooring', options: [
        { id: 'oak', label: 'Natural oak', color: '#c9a273' },
        { id: 'gray', label: 'Gray tile', color: '#8e9296' },
        { id: 'dark', label: 'Dark wood', color: '#5b4331' },
      ] },
    ],
  },
  {
    id: 'bathroom',
    label: 'Bathroom',
    groups: [
      { key: 'vanity', label: 'Vanity', options: [
        { id: 'white', label: 'White', color: '#f3efe8' },
        { id: 'sage', label: 'Sage', color: '#9bb09a' },
        { id: 'walnut', label: 'Walnut', color: '#6b4a34' },
      ] },
      { key: 'tile', label: 'Wall tile', options: [
        { id: 'white', label: 'White', color: '#f7f7f5' },
        { id: 'blue', label: 'Soft blue', color: '#b9cfdb' },
        { id: 'charcoal', label: 'Charcoal', color: '#4a4f55' },
      ] },
      { key: 'floor', label: 'Flooring', options: [
        { id: 'stone', label: 'Stone', color: '#b9b3a8' },
        { id: 'dark', label: 'Dark tile', color: '#4d5156' },
        { id: 'wood', label: 'Wood look', color: '#b58d62' },
      ] },
      { key: 'fixtures', label: 'Fixtures', options: [
        { id: 'chrome', label: 'Chrome', color: '#c7ccd1' },
        { id: 'black', label: 'Matte black', color: '#1f2124' },
        { id: 'brass', label: 'Brushed brass', color: '#c2a15a' },
      ] },
    ],
  },
]

export type Choice = Record<string, string>
export const defaultChoice = (room: RoomDef): Choice =>
  Object.fromEntries(room.groups.map((g) => [g.key, g.options[0]!.id]))

const pick = (room: RoomDef, choice: Choice, key: string): string => {
  const g = room.groups.find((x) => x.key === key)!
  return (g.options.find((o) => o.id === choice[key]) ?? g.options[0]!).color
}

function shade(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16)
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(v + amt)))
  const r = f((n >> 16) & 255), g = f((n >> 8) & 255), b = f(n & 255)
  return '#' + [r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('')
}

function kitchen(c: { wall: string; cab: string; counter: string; splash: string; floor: string; hw: string; old: boolean }): string {
  const line = shade(c.cab, -28)
  const doors = (xs: number[], y: number, h: number, w: number) =>
    xs.map((x) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${c.cab}" stroke="${line}" stroke-width="2"/><rect x="${x + w - 12}" y="${y + h / 2 - 8}" width="4" height="16" rx="2" fill="${c.hw}"/>`).join('')
  const tiles = c.old
    ? ''
    : Array.from({ length: 8 }, (_, i) => `<line x1="20" x2="580" y1="${140 + i * 10}" y2="${140 + i * 10}" stroke="${shade(c.splash, -22)}" stroke-width="1"/>`).join('')
  const planks = Array.from({ length: 9 }, (_, i) => `<line x1="${20 + i * 70}" x2="${i * 70 - 10}" y1="335" y2="380" stroke="${shade(c.floor, -26)}" stroke-width="1.5"/>`).join('')
  return `<svg viewBox="0 0 600 380" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid slice"><rect width="600" height="380" fill="${c.wall}"/>
  <rect x="268" y="38" width="64" height="86" fill="#cfe3ee" stroke="${shade(c.wall, -40)}" stroke-width="4"/><line x1="300" x2="300" y1="38" y2="124" stroke="${shade(c.wall, -40)}" stroke-width="3"/>
  ${doors([30, 100, 170], 40, 100, 70)}${doors([360, 430, 500], 40, 100, 70)}
  <rect x="20" y="140" width="560" height="76" fill="${c.splash}"/>${tiles}
  <rect x="14" y="214" width="572" height="22" fill="${c.counter}" stroke="${shade(c.counter, -30)}" stroke-width="1.5"/>
  ${doors([20, 112, 204, 296, 388, 480], 236, 100, 88)}
  <rect x="0" y="335" width="600" height="45" fill="${c.floor}"/>${planks}
  <rect x="236" y="190" width="28" height="24" rx="3" fill="${c.hw}" opacity=".8"/></svg>`
}

function bathroom(c: { wall: string; vanity: string; floor: string; fx: string; old: boolean }): string {
  const grout = shade(c.wall, -30)
  const grid = Array.from({ length: 12 }, (_, i) => `<line x1="${i * 50}" x2="${i * 50}" y1="0" y2="320" stroke="${grout}" stroke-width="1"/>`).join('') +
    Array.from({ length: 8 }, (_, i) => `<line x1="0" x2="600" y1="${i * 42}" y2="${i * 42}" stroke="${grout}" stroke-width="1"/>`).join('')
  const vline = shade(c.vanity, -30)
  return `<svg viewBox="0 0 600 380" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid slice"><rect width="600" height="380" fill="${c.wall}"/>${grid}
  <rect x="24" y="70" width="190" height="250" fill="${c.old ? '#d9d4c7' : '#eef3f6'}" stroke="${shade(c.wall, -50)}" stroke-width="3"/>
  <rect x="34" y="80" width="170" height="230" fill="${c.old ? '#cbc5b6' : '#dde8ee'}" opacity=".7"/>
  <circle cx="120" cy="110" r="12" fill="${c.fx}"/><rect x="116" y="110" width="8" height="40" fill="${c.fx}"/>
  <rect x="300" y="60" width="200" height="120" rx="${c.old ? 0 : 60}" fill="#dfeaf0" stroke="${c.fx}" stroke-width="6"/>
  <rect x="290" y="200" width="220" height="22" fill="${c.old ? '#d8d2c5' : '#f7f6f3'}" stroke="${shade('#d8d2c5', -30)}"/>
  <ellipse cx="400" cy="206" rx="46" ry="9" fill="#cfd6db"/><rect x="396" y="168" width="8" height="30" fill="${c.fx}"/><rect x="396" y="168" width="22" height="6" fill="${c.fx}"/>
  <rect x="290" y="222" width="220" height="100" fill="${c.vanity}" stroke="${vline}" stroke-width="2"/><line x1="400" x2="400" y1="222" y2="322" stroke="${vline}" stroke-width="2"/>
  <rect x="380" y="262" width="12" height="4" rx="2" fill="${c.fx}"/><rect x="408" y="262" width="12" height="4" rx="2" fill="${c.fx}"/>
  <rect x="0" y="320" width="600" height="60" fill="${c.floor}"/>${Array.from({ length: 7 }, (_, i) => `<line x1="${i * 100}" x2="${i * 100 - 20}" y1="320" y2="380" stroke="${shade(c.floor, -24)}" stroke-width="1.5"/>`).join('')}</svg>`
}

export function beforeSvg(room: RoomDef): string {
  return room.id === 'kitchen'
    ? kitchen({ wall: '#e4dccb', cab: '#b98a4f', counter: '#cfc6b0', splash: '#d6ccb4', floor: '#b8ac92', hw: '#7a5a2c', old: true })
    : bathroom({ wall: '#d6d1bf', vanity: '#a9824f', floor: '#b9b29c', fx: '#a89a78', old: true })
}

export function afterSvg(room: RoomDef, choice: Choice): string {
  if (room.id === 'kitchen') {
    return kitchen({ wall: '#f1eee8', cab: pick(room, choice, 'cabinets'), counter: pick(room, choice, 'counters'), splash: pick(room, choice, 'backsplash'), floor: pick(room, choice, 'floor'), hw: '#c2a15a', old: false })
  }
  return bathroom({ wall: pick(room, choice, 'tile'), vanity: pick(room, choice, 'vanity'), floor: pick(room, choice, 'floor'), fx: pick(room, choice, 'fixtures'), old: false })
}

/** Main finish color, used to tint an uploaded photo as a concept. */
export function tintColor(room: RoomDef, choice: Choice): string {
  return pick(room, choice, room.id === 'kitchen' ? 'cabinets' : 'vanity')
}

export function roomsFor(sample: string[]): RoomDef[] {
  const want = sample.map((s) => s.toLowerCase())
  const out = ROOMS.filter((r) => want.includes(r.id))
  return out.length ? out : ROOMS
}
