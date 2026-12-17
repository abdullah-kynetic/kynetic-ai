import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { requestApproval, isFirstMessage, type ApprovalKind } from '../approvals';
import type { Tx } from '../db/client';
import { contacts } from '../db/schema';
import { lineInputSchema } from '../quotes/totals';
import type { ToolOutcome } from './loop';

// SPEC-4-07 section 5. Portal tools an agent may call. The tenant always comes from the run, never from
// the arguments, and no tool here sends anything: the ones that act only open an approval.

export type ToolEnv = {
  tx: Tx;
  tenantId: string;
  agentRunId: string;
  /** The run's validated inputs. The subject contact is fixed by them, not by the model. */
  inputs: Record<string, unknown>;
  llmAuditId?: string;
};

export type PortalTool = {
  /** True when the tool changes something; the runtime records it as started before it runs. */
  sideEffect: boolean;
  run(env: ToolEnv, args: Record<string, unknown>): Promise<ToolOutcome>;
};

const refused = (reason: string): ToolOutcome => ({ status: 'refused', reason });

/** A model may not name a tenant, and may only name the contact the run is about. */
function subjectContact(env: ToolEnv, args: Record<string, unknown>): string | ToolOutcome {
  if ('tenantId' in args || 'tenant_id' in args) return refused('tenant_in_arguments');
  const parsed = z.uuid().safeParse(args.contactId ?? env.inputs.contactId);
  if (!parsed.success) return refused('invalid_arguments');
  if (parsed.data !== env.inputs.contactId) return refused('not_run_subject');
  return parsed.data;
}

async function contactInTenant(tx: Tx, id: string) {
  const [row] = await tx
    .select({
      id: contacts.id,
      firstName: contacts.firstName,
      status: contacts.status,
      tags: contacts.tags
    })
    .from(contacts)
    .where(and(eq(contacts.id, id), isNull(contacts.deletedAt)))
    .limit(1);
  return row ?? null;
}

const quoteArgs = z.strictObject({
  contactId: z.uuid().optional(),
  title: z.string().trim().min(1).max(200),
  lines: z.array(lineInputSchema).min(1).max(50)
});

const messageArgs = z.strictObject({
  contactId: z.uuid().optional(),
  channel: z.enum(['sms', 'email']),
  body: z.string().trim().min(1).max(1600),
  subject: z.string().trim().max(200).optional()
});

async function checkpoint(
  env: ToolEnv,
  kind: ApprovalKind,
  subjectType: string,
  summary: string,
  payload: Record<string, unknown>
): Promise<ToolOutcome> {
  const { approval } = await requestApproval(env.tx, env.tenantId, {
    kind,
    subjectType,
    subjectId: env.agentRunId,
    summary,
    payload,
    agentRunId: env.agentRunId,
    ...(env.llmAuditId ? { llmAuditId: env.llmAuditId } : {})
  });
  return {
    status: 'checkpoint',
    kind,
    approvalId: approval.id,
    output: { approvalId: approval.id, kind, note: 'Waiting for a person to decide.' }
  };
}

export const PORTAL_TOOLS: Record<string, PortalTool> = {
  get_contact: {
    sideEffect: false,
    async run(env, args) {
      const id = subjectContact(env, args);
      if (typeof id !== 'string') return id;
      // RLS scopes this read to the run's tenant: another tenant's id reads as not found.
      const row = await contactInTenant(env.tx, id);
      if (!row) return refused('not_in_tenant');
      return { status: 'ok', output: row };
    }
  },
  propose_quote: {
    sideEffect: true,
    async run(env, args) {
      const id = subjectContact(env, args);
      if (typeof id !== 'string') return id;
      const parsed = quoteArgs.safeParse(args);
      if (!parsed.success) return refused('invalid_arguments');
      if (!(await contactInTenant(env.tx, id))) return refused('not_in_tenant');
      const quote = { title: parsed.data.title, contactId: id, lines: parsed.data.lines };
      return checkpoint(env, 'money', 'agent_quote', `Draft quote: ${quote.title}`, {
        action: 'create_quote',
        quote
      });
    }
  },
  draft_message: {
    sideEffect: true,
    async run(env, args) {
      const id = subjectContact(env, args);
      if (typeof id !== 'string') return id;
      const parsed = messageArgs.safeParse(args);
      if (!parsed.success) return refused('invalid_arguments');
      if (!(await contactInTenant(env.tx, id))) return refused('not_in_tenant');
      // The portal decides first-message status; the model never does (SPEC-4-08 section 4).
      const kind: ApprovalKind = (await isFirstMessage(env.tx, id)) ? 'first_message' : 'other';
      return checkpoint(env, kind, 'agent_message', 'Draft message for a contact', {
        action: 'send_message',
        contactId: id,
        channel: parsed.data.channel,
        body: parsed.data.body,
        ...(parsed.data.subject ? { subject: parsed.data.subject } : {})
      });
    }
  }
};
