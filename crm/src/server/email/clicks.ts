import { eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { emailClicks, messages } from '../db/schema';
import { emitEvent } from '../events';
import { withTenant } from '../tenancy';
import {
  classifyClick,
  hashIp,
  isCountedClick,
  verifyLinkToken,
  type ClickClass
} from './link-token';
import { trackingSettings } from './templates';

// SPEC-6-05: GET /l/[token]. The tenant comes only from the verified token; the target URL comes only
// from the message's frozen link map. A bad token, a message this tenant cannot see, an index outside
// the map or a non-web URL all give the same 404 (no oracle, no open redirect).

export type ClickResult = { url: string; class: ClickClass } | null;

export async function resolveClick(
  secret: string | undefined,
  token: string,
  req: { method: string; userAgent: string | null; ip: string | null },
  opts: { db?: Db; now?: Date } = {}
): Promise<ClickResult> {
  const claims = verifyLinkToken(secret, token);
  if (!claims) return null;
  const cls = classifyClick(req);
  return withTenant(
    { tenantId: claims.tenantId, role: 'system' },
    async (tx) => {
      const [m] = await tx
        .select({
          id: messages.id,
          contactId: messages.contactId,
          linkMap: messages.linkMap
        })
        .from(messages)
        .where(eq(messages.id, claims.messageId))
        .limit(1);
      if (!m || !Array.isArray(m.linkMap)) return null;
      const url = (m.linkMap as unknown[])[claims.index];
      if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return null;
      try {
        if (!new URL(url).hostname) return null;
      } catch {
        return null;
      }
      const tracking = await trackingSettings(tx);
      if (tracking.trackClicks) {
        await tx.insert(emailClicks).values({
          tenantId: claims.tenantId,
          messageId: m.id,
          contactId: m.contactId,
          url,
          clickedAt: (opts.now ?? new Date()).toISOString(),
          userAgentClass: cls,
          ipHash: hashIp(req.ip, secret!)
        });
        if (isCountedClick(cls) && m.contactId) {
          await emitEvent(tx, {
            name: 'email.link_clicked',
            tenantId: claims.tenantId,
            actor: { type: 'system' },
            payload: { messageId: m.id, contactId: m.contactId }
          });
        }
      }
      return { url, class: cls };
    },
    { db: opts.db }
  );
}

/** Human clicks per message, for reports. Bots and privacy proxies are excluded (SPEC-6-05-A6). */
export async function countedClicks(
  tenantId: string,
  messageId: string,
  opts: { db?: Db } = {}
): Promise<number> {
  const rows = await withTenant(
    { tenantId, role: 'system' },
    (tx) =>
      tx
        .select({ cls: emailClicks.userAgentClass })
        .from(emailClicks)
        .where(eq(emailClicks.messageId, messageId)),
    { db: opts.db }
  );
  return rows.filter((r) => isCountedClick(r.cls as ClickClass)).length;
}
