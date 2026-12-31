import { randomBytes } from 'node:crypto';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { isAdminKeyOwner } from '../admin/admin-api-keys';
import type { StaffCaller } from '../admin/users';
import { inAgency } from '../agency';
import { getDb, type Db } from '../db/client';
import { ccAgentTokens } from '../db/schema';
import { AppError } from '../errors';
import { serviceApiEnabled } from '../service-auth/authenticate';
import { bearerFromHeader, hashSecret, hashesEqual } from '../service-auth/token';

// One token per agent: kcc_<16 hex prefix>_<64 hex secret>. Only sha256(secret) is stored. The scope is
// "tasks" and nothing else, so a leaked token can read and change this task list and reach no other
// part of the portal. The prefix "kcc_" keeps it from ever being taken for a client token or admin key.
const TOKEN_RE = /^kcc_([0-9a-f]{16})_([0-9a-f]{64})$/;
export const AGENT_SCOPE = 'tasks';

export function generateAgentToken() {
  const prefix = randomBytes(8).toString('hex');
  const secret = randomBytes(32).toString('hex');
  return { token: `kcc_${prefix}_${secret}`, prefix, keyHash: hashSecret(secret) };
}

export function parseAgentToken(raw: string) {
  const m = TOKEN_RE.exec(raw);
  return m ? { prefix: m[1]!, keyHash: hashSecret(m[2]!) } : null;
}

export type AgentContext = {
  tokenId: string;
  tenantId: string;
  agentName: string;
  scopes: string[];
};

/**
 * Resolves a bearer token to its agent, or null (the route answers 401 with no detail). Unknown,
 * malformed, wrong-secret and revoked tokens look the same. The owner's stop-all switch also stops
 * agent tokens. A scope is checked when one is asked for.
 */
export async function authenticateAgentToken(
  authorization: string | null | undefined,
  opts: { db?: Db; requiredScope?: string } = {}
): Promise<AgentContext | null> {
  const raw = bearerFromHeader(authorization);
  const parsed = raw ? parseAgentToken(raw) : null;
  if (!parsed) return null;
  const db = opts.db ?? getDb();
  if (!(await serviceApiEnabled(db))) return null;
  const rows = await db.execute<{
    id: string;
    tenant_id: string;
    agent_name: string;
    key_hash: string;
    scopes: string[];
    revoked_at: string | null;
  }>(sql`select * from cc_agent_token_lookup(${parsed.prefix})`);
  const row = rows[0];
  if (!row || !hashesEqual(row.key_hash, parsed.keyHash) || row.revoked_at) return null;
  const scopes = row.scopes.filter(Boolean);
  if (opts.requiredScope && !scopes.includes(opts.requiredScope)) return null;
  await db.execute(sql`select cc_agent_token_touch(${row.id}::uuid)`);
  return { tokenId: row.id, tenantId: row.tenant_id, agentName: row.agent_name, scopes };
}

type Options = { db?: Db; ownerEmail?: string | null };

async function assertOwner(caller: StaffCaller, opts: Options) {
  // Same gate as the admin API keys: only the one verified owner manages credentials.
  if (!(await isAdminKeyOwner(caller, { db: opts.db, ownerEmail: opts.ownerEmail })))
    throw new AppError('FORBIDDEN');
}

export type AgentTokenSummary = {
  id: string;
  agentName: string;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
};

export async function listAgentTokens(
  caller: StaffCaller,
  opts: Options = {}
): Promise<AgentTokenSummary[]> {
  await assertOwner(caller, opts);
  return inAgency(
    caller,
    async (tx) => {
      const rows = await tx
        .select({
          id: ccAgentTokens.id,
          agentName: ccAgentTokens.agentName,
          scopes: ccAgentTokens.scopes,
          createdAt: ccAgentTokens.createdAt,
          lastUsedAt: ccAgentTokens.lastUsedAt,
          revokedAt: ccAgentTokens.revokedAt
        })
        .from(ccAgentTokens)
        .orderBy(desc(ccAgentTokens.createdAt));
      return rows;
    },
    opts
  );
}

/** Issues the one live token for an agent. The raw token is returned once and never stored or logged. */
export async function issueAgentToken(
  caller: StaffCaller,
  agentName: string,
  opts: Options = {}
): Promise<{ id: string; token: string }> {
  await assertOwner(caller, opts);
  const name = agentName.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9 _-]{0,39}$/.test(name))
    throw new AppError('VALIDATION_FAILED', {
      message: 'Agent name: 1 to 40 letters, numbers, spaces, dashes or underscores.'
    });
  const t = generateAgentToken();
  return inAgency(
    caller,
    async (tx, tenantId) => {
      const live = await tx
        .select({ id: ccAgentTokens.id })
        .from(ccAgentTokens)
        .where(
          and(
            isNull(ccAgentTokens.revokedAt),
            sql`lower(${ccAgentTokens.agentName}) = lower(${name})`
          )
        );
      if (live.length)
        throw new AppError('CONFLICT', {
          message: 'That agent already has a live token. Revoke it first.'
        });
      const [row] = await tx
        .insert(ccAgentTokens)
        .values({
          tenantId,
          agentName: name,
          prefix: t.prefix,
          keyHash: t.keyHash,
          scopes: [AGENT_SCOPE],
          createdBy: caller.id
        })
        .returning({ id: ccAgentTokens.id });
      return { id: row!.id, token: t.token };
    },
    opts
  );
}

export async function revokeAgentToken(
  caller: StaffCaller,
  id: string,
  opts: Options = {}
): Promise<boolean> {
  await assertOwner(caller, opts);
  return inAgency(
    caller,
    async (tx) => {
      const rows = await tx
        .update(ccAgentTokens)
        .set({ revokedAt: new Date().toISOString() })
        .where(and(eq(ccAgentTokens.id, id), isNull(ccAgentTokens.revokedAt)))
        .returning({ id: ccAgentTokens.id });
      return rows.length > 0;
    },
    opts
  );
}
