// HTML escaping and safe JSON-LD serialisation.

/** @param {unknown} v @returns {string} */
export function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Serialise JSON for a <script type="application/ld+json"> block (no early close tag). */
export function jsonForScript(/** @type {unknown} */ obj) {
  return JSON.stringify(obj).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

/** Keep only digits and a leading plus, for tel: links. */
export function telFromDisplay(/** @type {string} */ display) {
  const digits = String(display).replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) return digits;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return digits;
}

/** Slug for ids and file names. */
export function slugify(/** @type {string} */ s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
