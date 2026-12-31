// Template registry: render function + stylesheet per template.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { render as luxury } from './luxury/render.js';
import { render as bold } from './bold/render.js';
import { render as warm } from './warm/render.js';
import { render as minimal } from './minimal/render.js';
import { render as leadgen } from './leadgen/render.js';

const here = path.dirname(fileURLToPath(import.meta.url));
/** @param {string} name */
const css = (name) => readFileSync(path.join(here, name, 'styles.css'), 'utf8');

/** @type {Record<string, {render: (cfg: any, opts: {formEndpoint: string}) => string, css: string}>} */
export const TEMPLATES = {
  luxury: { render: luxury, css: css('luxury') },
  bold: { render: bold, css: css('bold') },
  warm: { render: warm, css: css('warm') },
  minimal: { render: minimal, css: css('minimal') },
  leadgen: { render: leadgen, css: css('leadgen') },
};
