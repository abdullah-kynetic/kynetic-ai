// Template registry data only (no rendering code), so config.js can read defaults without importing renderers.
/**
 * @typedef {Object} FontFile
 * @property {string} family
 * @property {string} file   file name inside src/fonts
 * @property {string} weight CSS weight or range, for example "400" or "300 800"
 * @property {'normal'|'italic'} [style]
 * @property {boolean} [preload]
 */
/**
 * @typedef {Object} TemplateMeta
 * @property {string} name
 * @property {string} label
 * @property {string} description
 * @property {string} suits
 * @property {{primary: string, accent: string, background: string, text: string, dark: string}} colors
 * @property {'dark'|'light'|'warm'} art
 * @property {FontFile[]} fonts
 * @property {string} model
 */

/** @type {Record<string, TemplateMeta>} */
export const TEMPLATE_META = {
  luxury: {
    name: 'luxury',
    label: 'Luxury design-build',
    description: 'Full-bleed project imagery, editorial serif headlines, warm olive and cream, projects as large case studies and a quiet consultation call to action.',
    suits: 'High-end design-build firms selling whole-home and architectural remodels.',
    colors: { primary: '#4a4a2e', accent: '#b08d57', background: '#f4efe4', text: '#24231c', dark: '#1d1e14' },
    art: 'dark',
    model: 'Intora (style reference only)',
    fonts: [
      { family: 'Cormorant Garamond', file: 'cormorant-garamond-latin-500-normal.woff2', weight: '500', preload: true },
      { family: 'Cormorant Garamond', file: 'cormorant-garamond-latin-400-italic.woff2', weight: '400', style: 'italic' },
      { family: 'Jost', file: 'jost-latin-400-normal.woff2', weight: '400', preload: true },
      { family: 'Jost', file: 'jost-latin-500-normal.woff2', weight: '500' },
    ],
  },
  bold: {
    name: 'bold',
    label: 'Bold modern contractor',
    description: 'Huge condensed uppercase headline with a bright highlight block, blueprint grid, monospace labels, numbered build stages and a project fact card.',
    suits: 'Builders and general contractors who win on bids, additions and structural work.',
    colors: { primary: '#111111', accent: '#ffd400', background: '#f2f5f8', text: '#111418', dark: '#0b0f14' },
    art: 'light',
    model: 'Contractor & Builder "Girder" (style reference only)',
    fonts: [
      { family: 'Barlow Condensed', file: 'barlow-condensed-latin-800-normal.woff2', weight: '800', preload: true },
      { family: 'Barlow Condensed', file: 'barlow-condensed-latin-700-normal.woff2', weight: '700' },
      { family: 'Barlow', file: 'barlow-latin-400-normal.woff2', weight: '400', preload: true },
      { family: 'Barlow', file: 'barlow-latin-600-normal.woff2', weight: '600' },
      { family: 'JetBrains Mono', file: 'jetbrains-mono-latin-500-normal.woff2', weight: '500' },
    ],
  },
  warm: {
    name: 'warm',
    label: 'Warm family-owned',
    description: 'Friendly hero with an owner card, rounded soft shapes, cream and terracotta, a booking-status pill and a personal, neighbourly tone.',
    suits: 'Owner-operated and family remodelers who sell on trust and personal service.',
    colors: { primary: '#b5532f', accent: '#e8b04a', background: '#fbf4e9', text: '#3a2a21', dark: '#3b2a22' },
    art: 'warm',
    model: 'TheContractor (style reference only)',
    fonts: [
      { family: 'Fraunces', file: 'fraunces-latin-wght-normal.woff2', weight: '100 900', preload: true },
      { family: 'Nunito', file: 'nunito-latin-wght-normal.woff2', weight: '200 1000', preload: true },
    ],
  },
  minimal: {
    name: 'minimal',
    label: 'Minimal architectural',
    description: 'White space, a clean geometric sans, thin lines, town pills above the headline, one large interior with floating stat cards and restrained black pill buttons.',
    suits: 'Design-led renovators and studios whose work should speak quietly.',
    colors: { primary: '#0e0e0e', accent: '#1f6f5b', background: '#fafaf8', text: '#151515', dark: '#0e0e0e' },
    art: 'light',
    model: 'Renov (style reference only)',
    fonts: [{ family: 'Manrope', file: 'manrope-latin-wght-normal.woff2', weight: '200 800', preload: true }],
  },
  leadgen: {
    name: 'leadgen',
    label: 'High-conversion local lead-gen',
    description: 'Dark photo hero with the quote form inside it, top offer bar, phone button, review stars, trust badges, before and after gallery and a sticky call bar on phones.',
    suits: 'Kitchen, bath and repair specialists that live on inbound calls and quote requests.',
    colors: { primary: '#0b5fd1', accent: '#ff7a00', background: '#ffffff', text: '#14202e', dark: '#0e1a2b' },
    art: 'dark',
    model: 'Tradeline (style reference only)',
    fonts: [{ family: 'Archivo', file: 'archivo-latin-wght-normal.woff2', weight: '100 900', preload: true }],
  },
};

export const TEMPLATE_NAMES = Object.keys(TEMPLATE_META);
