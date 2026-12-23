import type { ConsentChannel, ContactDecision } from '../consent';
import type { CanContactOpts } from '../consent';

/** `tenant_modules.module_key` values (DATABASE.md). The caller names the module the send belongs to. */
export type OutboundModule =
  | 'alex_core'
  | 'quote_followup'
  | 'after_hours'
  | 'missed_call_textback'
  | 'reactivation'
  | 'opm'
  | 'crm'
  | 'followup_bundle'
  | 'quotes'
  | 'invoices'
  | 'email_marketing'
  | 'collections'
  | 'referral_requests';

/** Who started the send. Existing callers are 'user' by default; the AI's own sends say 'ai' (SPEC-1-AUTO). */
export type OutboundInitiator = 'user' | 'ai' | 'system';

export type OutboundRequest = {
  contactId: string;
  channel: ConsentChannel;
  module: OutboundModule;
  purpose?: string;
  initiator?: OutboundInitiator;
};

export type OutboundGateOpts = Pick<CanContactOpts, 'tx' | 'db' | 'stateWindows'> & {
  /**
   * The global kill switch (SECURITY 3.9). Defaults to `OUTBOUND_ENABLED` from the parsed env, which
   * is false everywhere except production. Tests and the M8b operations tools pass it explicitly.
   */
  outboundEnabled?: boolean;
  /**
   * Calls per tenant per rolling hour (SECURITY 5.4). The doc asks for this cap but gives no number,
   * so nothing is enforced until the caller supplies one.
   */
  tenantHourlyCallCap?: number;
  /**
   * Only for the one confirmation or HELP reply that answers an inbound SMS (SECURITY 3.3). Keeps
   * the kill switch, tenant, module, pause and A2P checks, and skips consent, DNC and quiet hours,
   * which a STOP has just made unsatisfiable. Never set for a send the business starts.
   */
  replyToInbound?: boolean;
  /** Same as `OutboundRequest.initiator`, for callers (like `sendSms`) that pass gate opts but not request fields. */
  initiator?: OutboundInitiator;
  /**
   * False for a read-only preview (the compose box asking "could I send?"). Skips the blocked
   * activity rows. Defaults to true, so every real send is still logged.
   */
  audit?: boolean;
};

/** Same shape as `canContact`: allow, or one deny reason (and `retryAt` for quiet hours). */
export type GateDecision = ContactDecision;

/** Per-contact ceiling on outbound calls, regardless of `alex_configs.retry` (SECURITY 5.4). */
export const CONTACT_CALL_CAPS = { perDay: 3, perWeek: 6 } as const;

/**
 * SPEC-4-S1-01: the rule list the gate applies, in order. Bump `GATE_RULES_VERSION` by hand when any
 * rule in `gate.ts` or the consent check changes; `tests/unit/gate-version.test.ts` pins a hash of
 * this list so adding or removing a rule without a bump fails the build.
 */
export const GATE_RULES = [
  'outbound_disabled',
  'global_pause',
  'tenant_kill',
  'tenant_suspended',
  'spend_cap',
  'module_off',
  'alex_paused',
  'sms_not_approved',
  'rate_cap',
  'autonomy',
  'no_consent',
  'consent_revoked',
  'opted_out',
  'internal_dnc',
  'quiet_hours',
  'unknown_timezone'
] as const;
export const GATE_RULES_VERSION = '2026-12-16.1';
