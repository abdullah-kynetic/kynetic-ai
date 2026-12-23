import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { sql } from "drizzle-orm";
import { audit } from "../audit";
import { getDb, type Db } from "../db/client";
import { AppError, ValidationError } from "../errors";
import { withTenant, type TenantContextInput } from "../tenancy";
import {
  getPaymentProvider,
  type Capabilities,
  type ConnectionStatus,
  type Ctx,
  type Health,
  type PaymentProvider,
  type PaymentProviderId,
} from "./adapters";

// SPEC-3-03 (S3-14): the per-client payment connection record and its service. Manual (record only) exists
// for every client from day one. No provider call happens here unless the caller passes an adapter, and
// PROVIDER_MODE stays stub: the only adapter that ships is Manual.

export const CONNECT_STATE_TTL_MS = 10 * 60 * 1000;
const PROVIDERS: readonly PaymentProviderId[] = [
  "manual",
  "stripe",
  "square",
  "quickbooks",
  "paypal",
];

export type PaymentConnection = {
  id: string;
  provider: PaymentProviderId;
  mode: "test" | "live";
  externalAccountId: string | null;
  status: ConnectionStatus;
  health: "unknown" | Health;
  lastHealthAt: string | null;
  capabilities: Partial<Capabilities>;
  isDefault: boolean;
  createdAt: string;
  endedAt: string | null;
};

type Row = {
  id: string;
  provider: PaymentProviderId;
  mode: "test" | "live";
  external_account_id: string | null;
  status: ConnectionStatus;
  health: PaymentConnection["health"];
  last_health_at: string | null;
  capabilities: Partial<Capabilities>;
  is_default: boolean;
  created_at: string;
  ended_at: string | null;
};

const COLS = sql`id, provider, mode, external_account_id, status, health, last_health_at::text,
  capabilities, is_default, created_at::text, ended_at::text`;

function fromRow(r: Row): PaymentConnection {
  return {
    id: r.id,
    provider: r.provider,
    mode: r.mode,
    externalAccountId: r.external_account_id,
    status: r.status,
    health: r.health,
    lastHealthAt: r.last_health_at,
    capabilities: r.capabilities,
    isDefault: r.is_default,
    createdAt: r.created_at,
    endedAt: r.ended_at,
  };
}

type Opts = {
  db?: Db;
  now?: () => Date;
  adapter?: (id: PaymentProviderId) => PaymentProvider;
};

function requireOwner(ctx: TenantContextInput) {
  if (ctx.role !== "owner" && ctx.role !== "admin")
    throw new AppError("FORBIDDEN");
}

/** All connections for the client, Manual first. No secrets, no nonce. */
export async function listPaymentConnections(
  ctx: TenantContextInput,
  opts: Opts = {},
): Promise<PaymentConnection[]> {
  return withTenant(
    ctx,
    async (tx) => {
      const rows = Array.from(
        await tx.execute<Row>(
          sql`SELECT ${COLS} FROM payment_connections WHERE tenant_id = ${ctx.tenantId}
              ORDER BY (provider = 'manual') DESC, created_at`,
        ),
      );
      return rows.map(fromRow);
    },
    { db: opts.db ?? getDb() },
  );
}

export async function getPaymentConnection(
  ctx: TenantContextInput,
  id: string,
  opts: Opts = {},
): Promise<PaymentConnection | null> {
  const all = await listPaymentConnections(ctx, opts);
  return all.find((c) => c.id === id) ?? null;
}

/** What an adapter call needs. A revoked connection makes every adapter call throw (SPEC-3-03-A5). */
export function adapterCtx(
  tenantId: string,
  c: Pick<PaymentConnection, "id" | "status">,
): Ctx {
  return { tenantId, connectionId: c.id, connectionStatus: c.status };
}

function stateSecret(): string {
  const s = process.env.BETTER_AUTH_SECRET;
  if (!s || s.length < 32)
    throw new Error("BETTER_AUTH_SECRET is required to sign connect state");
  return s;
}

const hashNonce = (n: string) => createHash("sha256").update(n).digest("hex");
const sign = (body: string) =>
  createHmac("sha256", stateSecret()).update(body).digest("base64url");

type StatePayload = { t: string; c: string; n: string; e: number };

function encodeState(p: StatePayload): string {
  const body = Buffer.from(JSON.stringify(p), "utf8").toString("base64url");
  return `${body}.${sign(body)}`;
}

function decodeState(state: string): StatePayload | null {
  const [body, mac, extra] = state.split(".");
  if (!body || !mac || extra !== undefined) return null;
  const want = Buffer.from(sign(body));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const p = JSON.parse(
      Buffer.from(body, "base64url").toString("utf8"),
    ) as StatePayload;
    return typeof p.t === "string" &&
      typeof p.c === "string" &&
      typeof p.n === "string" &&
      typeof p.e === "number"
      ? p
      : null;
  } catch {
    return null;
  }
}

/**
 * Owner starts connecting a processor. Creates one pending connection per provider and returns a signed,
 * tenant-bound, 10-minute state for the callback. Manual is always connected, so it answers CONFLICT.
 */
export async function startPaymentConnection(
  ctx: TenantContextInput,
  input: { provider: PaymentProviderId },
  opts: Opts = {},
): Promise<{
  connection: PaymentConnection;
  state: string;
  authorizeUrl?: string;
}> {
  requireOwner(ctx);
  if (!PROVIDERS.includes(input.provider))
    throw new ValidationError({ provider: ["unsupported"] });
  if (input.provider === "manual")
    throw new AppError("CONFLICT", { message: "Manual is already connected." });
  const now = (opts.now ?? (() => new Date()))();
  const adapter = (opts.adapter ?? getPaymentProvider)(input.provider);
  const nonce = randomBytes(24).toString("base64url");
  const expires = new Date(now.getTime() + CONNECT_STATE_TTL_MS);

  const result = await withTenant(
    ctx,
    async (tx) => {
      const existing = Array.from(
        await tx.execute<Row>(
          sql`SELECT ${COLS} FROM payment_connections
              WHERE tenant_id = ${ctx.tenantId} AND provider = ${input.provider}
                AND status IN ('pending','active','degraded') FOR UPDATE`,
        ),
      )[0];
      if (existing && existing.status !== "pending")
        throw new AppError("CONFLICT", {
          message: "That processor is already connected.",
        });
      let id = existing?.id;
      if (id) {
        await tx.execute(
          sql`UPDATE payment_connections SET connect_nonce_hash = ${hashNonce(nonce)},
                connect_nonce_expires_at = ${expires.toISOString()}::timestamptz, updated_at = now()
              WHERE tenant_id = ${ctx.tenantId} AND id = ${id}`,
        );
      } else {
        id = Array.from(
          await tx.execute<{ id: string }>(
            sql`INSERT INTO payment_connections (tenant_id, provider, status, connect_nonce_hash, connect_nonce_expires_at)
                VALUES (${ctx.tenantId}, ${input.provider}, 'pending', ${hashNonce(nonce)},
                        ${expires.toISOString()}::timestamptz)
                RETURNING id`,
          ),
        )[0]!.id;
      }
      await audit(tx, {
        action: "payments.connection.started",
        entity: "payment_connection",
        entityId: id,
        after: { provider: input.provider },
      });
      const row = Array.from(
        await tx.execute<Row>(
          sql`SELECT ${COLS} FROM payment_connections WHERE tenant_id = ${ctx.tenantId} AND id = ${id}`,
        ),
      )[0]!;
      return fromRow(row);
    },
    { db: opts.db ?? getDb() },
  );
  const state = encodeState({
    t: ctx.tenantId,
    c: result.id,
    n: nonce,
    e: expires.getTime(),
  });
  const started = await adapter.connect(adapterCtx(ctx.tenantId, result), {
    state,
  });
  return { connection: result, state, authorizeUrl: started.authorizeUrl };
}

/**
 * Callback. The state must be signed by us, unexpired, bound to the tenant of the session, and unused:
 * the nonce is cleared in the same statement that activates the connection, so a second use finds nothing.
 */
export async function completePaymentConnection(
  ctx: TenantContextInput,
  input: { state: string; query?: Record<string, string> },
  opts: Opts = {},
): Promise<PaymentConnection> {
  const now = (opts.now ?? (() => new Date()))();
  const p = decodeState(input.state);
  if (!p || p.t !== ctx.tenantId || p.e < now.getTime())
    throw new ValidationError({ state: ["invalid"] });
  const connection = await getPaymentConnection(ctx, p.c, opts);
  if (!connection || connection.status !== "pending")
    throw new ValidationError({ state: ["invalid"] });
  const adapter = (opts.adapter ?? getPaymentProvider)(connection.provider);
  const patch = await adapter.completeConnect(
    adapterCtx(ctx.tenantId, connection),
    input.query ?? {},
  );
  return withTenant(
    ctx,
    async (tx) => {
      const rows = Array.from(
        await tx.execute<Row>(
          sql`UPDATE payment_connections SET status = ${patch.status}, external_account_id = ${patch.externalAccountId},
                capabilities = ${JSON.stringify(patch.capabilities)}::jsonb, health = 'unknown',
                connect_nonce_hash = NULL, connect_nonce_expires_at = NULL, updated_at = now()
              WHERE tenant_id = ${ctx.tenantId} AND id = ${p.c} AND status = 'pending'
                AND connect_nonce_hash = ${hashNonce(p.n)} AND connect_nonce_expires_at > ${now.toISOString()}::timestamptz
              RETURNING ${COLS}`,
        ),
      );
      if (rows.length === 0)
        throw new ValidationError({ state: ["already_used"] });
      await audit(tx, {
        action: "payments.connection.active",
        entity: "payment_connection",
        entityId: p.c,
        after: { provider: connection.provider },
      });
      return fromRow(rows[0]!);
    },
    { db: opts.db ?? getDb() },
  );
}

/** Invoices that still point customers at this connection. */
export async function countOpenPaymentRequests(
  ctx: TenantContextInput,
  connectionId: string,
  opts: Opts = {},
): Promise<number> {
  return withTenant(
    ctx,
    async (tx) => {
      const r = Array.from(
        await tx.execute<{ n: number }>(
          sql`SELECT count(*)::int AS n FROM invoices
              WHERE tenant_id = ${ctx.tenantId} AND connection_id = ${connectionId} AND deleted_at IS NULL
                AND status IN ('sent','viewed','partially_paid')`,
        ),
      )[0]!;
      return r.n;
    },
    { db: opts.db ?? getDb() },
  );
}

/**
 * Owner disconnects. Refused with CONFLICT while open payment requests exist unless `acknowledge` is true.
 * Repeating it is a no-op. Manual cannot be disconnected. Metadata stays for the audit trail.
 */
export async function disconnectPaymentConnection(
  ctx: TenantContextInput,
  input: { id: string; confirm: boolean; acknowledge?: boolean },
  opts: Opts = {},
): Promise<{ connection: PaymentConnection; openRequests: number }> {
  requireOwner(ctx);
  if (!input.confirm) throw new ValidationError({ confirm: ["required"] });
  const current = await getPaymentConnection(ctx, input.id, opts);
  if (!current) throw new AppError("NOT_FOUND");
  if (current.provider === "manual")
    throw new ValidationError({ id: ["manual_cannot_be_disconnected"] });
  const openRequests = await countOpenPaymentRequests(ctx, input.id, opts);
  if (current.status === "disconnected")
    return { connection: current, openRequests };
  if (openRequests > 0 && !input.acknowledge)
    throw new AppError("CONFLICT", {
      message: `${openRequests} open payment request(s) would stop working. Acknowledge to continue.`,
    });
  const adapter = (opts.adapter ?? getPaymentProvider)(current.provider);
  await adapter.disconnect(adapterCtx(ctx.tenantId, current));
  const connection = await withTenant(
    ctx,
    async (tx) => {
      const rows = Array.from(
        await tx.execute<Row>(
          sql`UPDATE payment_connections SET status = 'disconnected', is_default = false, ended_at = now(),
                connect_nonce_hash = NULL, connect_nonce_expires_at = NULL, updated_at = now()
              WHERE tenant_id = ${ctx.tenantId} AND id = ${input.id} RETURNING ${COLS}`,
        ),
      );
      await audit(tx, {
        action: "payments.connection.ended",
        entity: "payment_connection",
        entityId: input.id,
        after: {
          provider: current.provider,
          openRequests,
          acknowledged: !!input.acknowledge,
        },
      });
      return fromRow(rows[0]!);
    },
    { db: opts.db ?? getDb() },
  );
  return { connection, openRequests };
}
