import type { Db } from '../db/client';
import { getToolProvider } from './provider-factory';
import { ProviderError, type ToolProvider, type ToolkitStatus } from './provider';
import { composioUserIdFor, markConnectionActive } from './service';
import { signState, verifyState } from './state-token';

export const TOOLS_SETTINGS_PATH = '/dashboard/settings/tools';
export const TOOLS_CALLBACK_PATH = '/api/tools/connections/callback';

/**
 * Where the provider sends the client back after sign-in. With the callback flag on and its secret
 * set, that is the callback route with a state signed for this tenant and toolkit; otherwise it is the
 * settings page and the connection stays pending (SPEC-COMP section 5).
 */
export function connectCallbackUrl(
  requestUrl: string,
  tenantId: string,
  toolkit: string,
  cfg: { enabled: boolean; secret?: string },
  now = Date.now()
): string {
  if (!cfg.enabled || !cfg.secret) return new URL(TOOLS_SETTINGS_PATH, requestUrl).toString();
  const url = new URL(TOOLS_CALLBACK_PATH, requestUrl);
  url.searchParams.set('state', signState({ tenantId, toolkit }, cfg.secret, now));
  return url.toString();
}

export type CallbackResult =
  | { ok: true; status: ToolkitStatus }
  | { ok: false; reason: 'bad_state' | 'unavailable' };

/**
 * The public callback. The signed state names the tenant and toolkit; the connection turns active only
 * when the provider itself reports it active, so a replayed or prefetched link cannot fake a connection.
 * Idempotent on (tenant, toolkit).
 */
export async function completeConnection(
  state: string,
  deps: { secret?: string; provider?: ToolProvider; db?: Db; now?: number }
): Promise<CallbackResult> {
  if (!deps.secret || !state) return { ok: false, reason: 'bad_state' };
  const claim = verifyState(state, deps.secret, deps.now);
  if (!claim) return { ok: false, reason: 'bad_state' };
  const provider = deps.provider ?? getToolProvider();
  let status: ToolkitStatus;
  try {
    status = await provider.getStatus({
      composioUserId: composioUserIdFor(claim.tenantId),
      toolkit: claim.toolkit
    });
  } catch (e) {
    if (e instanceof ProviderError) return { ok: false, reason: 'unavailable' };
    throw e;
  }
  if (status === 'active') {
    await markConnectionActive({ tenantId: claim.tenantId, role: 'system' }, claim.toolkit, {
      db: deps.db
    });
  }
  return { ok: true, status };
}
