// Tiny JSON Schema checker covering only the keywords site.schema.json uses
// (type, required, properties, additionalProperties, enum, pattern, minimum, maximum, minItems, items, oneOf, $ref to $defs).
// No dependencies. Returns a list of "path: message" problems.

/**
 * @param {any} schema root schema (for $defs)
 * @param {any} node schema node
 * @param {any} value
 * @param {string} at
 * @returns {string[]}
 */
function check(schema, node, value, at) {
  if (node.$ref) {
    const name = String(node.$ref).replace('#/$defs/', '');
    return check(schema, schema.$defs[name], value, at);
  }
  /** @type {string[]} */
  const out = [];
  if (node.oneOf) {
    const hits = node.oneOf.filter((/** @type {any} */ n) => check(schema, n, value, at).length === 0).length;
    if (hits !== 1) out.push(`${at}: matches ${hits} of ${node.oneOf.length} allowed shapes`);
    return out;
  }
  if (node.enum && !node.enum.includes(value)) out.push(`${at}: "${value}" is not one of ${node.enum.join(', ')}`);
  const t = node.type;
  if (t) {
    const actual = Array.isArray(value) ? 'array' : value === null ? 'null' : Number.isInteger(value) ? 'integer' : typeof value;
    const ok = t === actual || (t === 'number' && actual === 'integer');
    if (!ok) return [...out, `${at}: expected ${t}, got ${actual}`];
  }
  if (typeof value === 'string' && node.pattern && !new RegExp(node.pattern).test(value)) out.push(`${at}: does not match ${node.pattern}`);
  if (typeof value === 'number') {
    if (node.minimum !== undefined && value < node.minimum) out.push(`${at}: below minimum ${node.minimum}`);
    if (node.maximum !== undefined && value > node.maximum) out.push(`${at}: above maximum ${node.maximum}`);
  }
  if (Array.isArray(value)) {
    if (node.minItems !== undefined && value.length < node.minItems) out.push(`${at}: needs at least ${node.minItems} item(s)`);
    if (node.items) value.forEach((v, i) => out.push(...check(schema, node.items, v, `${at}[${i}]`)));
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const r of node.required || []) if (value[r] === undefined) out.push(`${at}.${r}: is required`);
    const props = node.properties || {};
    for (const [k, v] of Object.entries(value)) {
      if (props[k]) out.push(...check(schema, props[k], v, `${at}.${k}`));
      else if (node.additionalProperties === false) out.push(`${at}.${k}: is not allowed by the schema`);
    }
  }
  return out;
}

/** @param {any} schema @param {any} value @returns {string[]} */
export function validateAgainstSchema(schema, value) {
  return check(schema, schema, value, '$');
}
