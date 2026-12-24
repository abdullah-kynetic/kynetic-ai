import { z } from 'zod';
import { validateRule, type RepeatRule } from './periods';

export const HORIZONS = ['today', 'week', 'month'] as const;
export type Horizon = (typeof HORIZONS)[number];
export const PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
export type Priority = (typeof PRIORITIES)[number];

/** Who is making a change. Recorded on every task event. */
export type Actor =
  | { kind: 'user'; userId: string; label: string }
  | { kind: 'agent'; agentId: string; label: string }
  | { kind: 'system'; label: string };

export const SYSTEM_REFILL: Actor = { kind: 'system', label: 'Repeating task refill' };

const day = z.iso.date();
const agentName = z
  .string()
  .trim()
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9 _-]{0,39}$/,
    'Use 1 to 40 letters, numbers, spaces, dashes or underscores.'
  );

/** Owner: me (the admin) or a named agent. */
const owner = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('me') }),
  z.strictObject({ kind: z.literal('agent'), agent: agentName })
]);

const link = z.strictObject({
  kind: z.enum(['client', 'lead']),
  id: z.uuid(),
  label: z.string().trim().min(1).max(120)
});

const title = z.string().trim().min(1, 'Give the task a title.').max(200);
const notes = z.string().max(2000);

export const taskCreateSchema = z.strictObject({
  title,
  notes: notes.default(''),
  horizon: z.enum(HORIZONS).default('today'),
  dueOn: day.nullable().default(null),
  priority: z.enum(PRIORITIES).default('normal'),
  owner: owner.default({ kind: 'me' }),
  link: link.nullable().default(null)
});
export type TaskCreate = z.infer<typeof taskCreateSchema>;

export const taskUpdateSchema = z
  .strictObject({
    title: title.optional(),
    notes: notes.optional(),
    horizon: z.enum(HORIZONS).optional(),
    dueOn: day.nullable().optional(),
    priority: z.enum(PRIORITIES).optional(),
    owner: owner.optional(),
    link: link.nullable().optional(),
    status: z.enum(['open', 'done']).optional()
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to change.' });
export type TaskUpdate = z.infer<typeof taskUpdateSchema>;

const templateBase = {
  title,
  notes: notes.default(''),
  priority: z.enum(PRIORITIES).default('normal'),
  owner: owner.default({ kind: 'me' }),
  link: link.nullable().default(null),
  cadence: z.enum(['daily', 'weekly', 'monthly']),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7).default([]),
  monthDay: z.number().int().min(1).max(31).nullable().default(null)
};

export const templateCreateSchema = z.strictObject(templateBase).superRefine((v, ctx) => {
  const rule: RepeatRule = { cadence: v.cadence, weekdays: v.weekdays, monthDay: v.monthDay };
  const problem = validateRule(rule);
  if (problem) ctx.addIssue({ code: 'custom', message: problem });
});
export type TemplateCreate = z.infer<typeof templateCreateSchema>;

export const templateUpdateSchema = z.strictObject({
  title: title.optional(),
  notes: notes.optional(),
  priority: z.enum(PRIORITIES).optional(),
  owner: owner.optional(),
  link: link.nullable().optional(),
  cadence: z.enum(['daily', 'weekly', 'monthly']).optional(),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  monthDay: z.number().int().min(1).max(31).nullable().optional(),
  active: z.boolean().optional()
});
export type TemplateUpdate = z.infer<typeof templateUpdateSchema>;

export type TaskView = {
  id: string;
  title: string;
  notes: string;
  horizon: Horizon;
  dueOn: string | null;
  priority: Priority;
  owner: { kind: 'me' } | { kind: 'agent'; agent: string };
  link: { kind: 'client' | 'lead'; id: string; label: string } | null;
  status: 'open' | 'done';
  doneAt: string | null;
  doneBy: string | null;
  overdue: boolean;
  repeating: boolean;
  sortOrder: number;
  createdBy: string;
  createdAt: string;
};

export type TemplateView = {
  id: string;
  title: string;
  notes: string;
  priority: Priority;
  owner: TaskView['owner'];
  link: TaskView['link'];
  cadence: 'daily' | 'weekly' | 'monthly';
  weekdays: number[];
  monthDay: number | null;
  active: boolean;
  createdOn: string;
};
