import { z } from 'zod';
import { ValidationError } from '../errors';
import { parseInput } from '../validation';
import { HORIZONS, PRIORITIES } from './types';

// The MCP server passes flat inputs. These schemas turn them into the nested shapes the service takes.
// Only the owner's admin key reaches these (routes under /api/service/agency/command-center).

const flatFields = {
  title: z.string(),
  notes: z.string(),
  horizon: z.enum(HORIZONS),
  dueOn: z.iso.date().nullable(),
  priority: z.enum(PRIORITIES),
  /** An agent name, or an empty string for "me". */
  ownerAgent: z.string(),
  linkKind: z.enum(['client', 'lead']),
  linkId: z.uuid(),
  linkLabel: z.string()
};

function link(v: { linkKind?: string; linkId?: string; linkLabel?: string }) {
  const given = [v.linkKind, v.linkId, v.linkLabel].filter((x) => x !== undefined).length;
  if (given === 0) return undefined;
  if (given !== 3)
    throw new ValidationError({ linkKind: ['give linkKind, linkId and linkLabel together'] });
  return { kind: v.linkKind, id: v.linkId, label: v.linkLabel };
}

export const flatCreateSchema = z.strictObject({
  title: flatFields.title,
  notes: flatFields.notes.optional(),
  horizon: flatFields.horizon.optional(),
  dueOn: flatFields.dueOn.optional(),
  priority: flatFields.priority.optional(),
  ownerAgent: flatFields.ownerAgent.optional(),
  linkKind: flatFields.linkKind.optional(),
  linkId: flatFields.linkId.optional(),
  linkLabel: flatFields.linkLabel.optional()
});

export const flatUpdateSchema = z.strictObject({
  title: flatFields.title.optional(),
  notes: flatFields.notes.optional(),
  horizon: flatFields.horizon.optional(),
  dueOn: flatFields.dueOn.optional(),
  priority: flatFields.priority.optional(),
  status: z.enum(['open', 'done']).optional(),
  ownerAgent: flatFields.ownerAgent.optional(),
  linkKind: flatFields.linkKind.optional(),
  linkId: flatFields.linkId.optional(),
  linkLabel: flatFields.linkLabel.optional()
});

type Flat = z.infer<typeof flatUpdateSchema>;

function nested(f: Flat) {
  const out: Record<string, unknown> = {};
  for (const k of ['title', 'notes', 'horizon', 'dueOn', 'priority', 'status'] as const)
    if (f[k] !== undefined) out[k] = f[k];
  if (f.ownerAgent !== undefined)
    out.owner = f.ownerAgent.trim()
      ? { kind: 'agent', agent: f.ownerAgent.trim() }
      : { kind: 'me' };
  const l = link(f);
  if (l) out.link = l;
  return out;
}

export function fromFlatCreate(raw: unknown) {
  return nested(parseInput(flatCreateSchema, raw));
}

export function fromFlatUpdate(raw: unknown) {
  return nested(parseInput(flatUpdateSchema, raw));
}
