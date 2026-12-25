import type { Queue } from 'pg-boss';

// Every queue is declared here and created by setupJobs() under the owner role, because creating a
// queue is DDL and the runtime roles cannot run it. A feature that needs a queue adds it to this list.
// Payloads carry ids only (tenantId, record ids), never PII (SECURITY: logs and queues).
export const JOBS_SCHEMA = 'pgboss';

type QueueDef = Omit<Queue, 'name'>;

/** Retries back off exponentially: 30 s, 1 min, 2 min ... up to 6 tries. Exhausted jobs stay failed and visible. */
const retrying: QueueDef = {
  retryLimit: 6,
  retryDelay: 30,
  retryBackoff: true,
  retryDelayMax: 3600
};

export const QUEUES = {
  /** SPEC-1-01: create, suspend or close a tenant's texting account. One job per tenant and action. */
  'messaging.provision': { ...retrying, policy: 'short' },
  /** SPEC-1-05: fetch final price and segments for one message after a delay. */
  /** SPEC-1-05 A6: resolves messages stuck in `sent` by asking the provider. */
  'messaging.reconcile': { ...retrying, policy: 'short' },
  'messaging.price_fetch': { ...retrying, policy: 'short' },
  /** One job per emitted event; the dispatcher fans it out to subscribers. */
  'event.dispatch': retrying,
  /** One job per (event, subscriber), so a failing subscriber retries alone. */
  'event.subscriber': { ...retrying, policy: 'short' },
  /** One job per notification row, to email its recipients. */
  'notification.email': { ...retrying, policy: 'short' },
  /** One job per stored webhook_events row. */
  'webhook.process': { ...retrying, policy: 'short' },
  /** One job per outbound call attempt (F-78). A queued attempt is unique per tenant, contact, trigger and attempt. */
  'call.outbound': { ...retrying, policy: 'short' },
  /** Pulls Cal.com bookings into the portal calendar (KI-027). The handler no-ops unless sync is enabled. */
  'calendar.reconcile': { ...retrying, policy: 'short' },
  /** SPEC-2-05: copies staff Google Calendar busy time. The handler no-ops in stub mode or with the flag off. */
  'calendar.pull': { ...retrying, policy: 'short' },
  /** One delayed job per task/due-date version; the handler rechecks the live task before notifying. */
  'task.due': { ...retrying, policy: 'short' } /** One rebuildable tenant/day metrics rollup. */,
  'metrics.daily': { ...retrying, policy: 'short' },
  'automation.step': { ...retrying, policy: 'short' },
  'report.monthly': { ...retrying, policy: 'short' },
  'backup.run': { ...retrying, policy: 'short' },
  'agency.digest': { ...retrying, policy: 'short' },
  'agency.maintenance': { ...retrying, policy: 'short' },
  /** Lists due tenants and enqueues one metrics.daily job per tenant and day. */
  'metrics.fanout': { ...retrying, policy: 'short' },
  /** Lists tenants whose local day matches the report schedule and enqueues report.monthly. */
  'report.fanout': { ...retrying, policy: 'short' },
  /** Clears data that has passed the PRD decision 9 retention windows. */
  'retention.purge': { ...retrying, policy: 'short' },
  /** SPEC-5-06: scans one form file. Three retries (1, then about 2 and 4 minutes) before `scan_failed`. */
  'formfile.scan': {
    retryLimit: 3,
    retryDelay: 60,
    retryBackoff: true,
    retryDelayMax: 1800,
    policy: 'short'
  },
  /** One rebuildable tenant/day usage rollup. */
  'usage.daily': { ...retrying, policy: 'short' },
  /** Lists operating tenants and enqueues usage.daily. */
  'usage.fanout': { ...retrying, policy: 'short' },
  /** Monday client email. The handler no-ops unless both email flags are on. */
  'client.weekly_email': { ...retrying, policy: 'short' },
  'client.weekly_fanout': { ...retrying, policy: 'short' },
  /** In-app daily digest for Kynetic admins. Email stays off unless ADMIN_ALERT_EMAIL_ENABLED. */
  'admin.digest': { ...retrying, policy: 'short' },
  /** One client review request to send. Only enqueued, and only acted on, when REVIEW_REQUESTS_ENABLED is on. */
  'review.send': { ...retrying, policy: 'short' },
  /** SPEC-RR-01: one referral request to send. Only enqueued, and only acted on, when REFERRAL_REQUESTS_ENABLED is on. */
  'referral.send': { ...retrying, policy: 'short' },
  /** SPEC-2-08: daily Google review pull. The handler no-ops in stub mode or with the flag off. */
  'reviews.pull': { ...retrying, policy: 'short' },
  /** Evaluates the alert rules (dead worker, backups, disk, queue). One notice per rule per six hours. */
  'monitor.check': { ...retrying, policy: 'short' },
  /** SPEC-O1: closes runs stuck in running for over 15 minutes as failed (abandoned). */
  'runs.reap': { ...retrying, policy: 'short' },
  /** SPEC-4-07: one agent run (start, or resume after its approvals are decided). Ids only. */
  'agent.run': { ...retrying, policy: 'short' },
  /** SPEC-4-08: expires pending approvals past their deadline. Cron every 15 minutes. */
  'approvals.expire': { ...retrying, policy: 'short' },
  /** SPEC-COMP section 6 (T4-B2): hourly check of each active tool connection with the provider. */
  'tools.health': { ...retrying, policy: 'short' },
  /** SPEC-5-07: weekly re-check of every live landing page. Retries once; next week tries again. */
  'public.audit': { retryLimit: 1, retryDelay: 300, policy: 'short' },
  /** SPEC-O1: nulls step payloads after 30 days and deletes runs after 13 months. */
  'runs.retention': { ...retrying, policy: 'short' },
  /** Deletes expired rate-limit counters. */
  'security.rate_limit_purge': { ...retrying, policy: 'short' },
  /** SPEC-2-03. Sends due appointment confirmations and reminders; the handler no-ops unless BOOKING_REMINDERS_ENABLED. */
  'booking.reminders': { ...retrying, policy: 'short' },
  /** SPEC-ER-01. Sends due estimate-visit reminders; the handler no-ops unless ESTIMATE_REMINDERS_ENABLED. */
  'estimate.reminders': { ...retrying, policy: 'short' },
  /** One problem scan (free passive reads of one business). Ids only; retries twice, then the scan row shows failed. */
  'problemscan.run': { retryLimit: 2, retryDelay: 60, retryBackoff: true, policy: 'short' },
  /** One zip export for an offboarded client. */
  'tenant.export': { ...retrying, policy: 'short' },
  /** SPEC-1-08. One delayed job per missed-call text-back row; the handler re-checks the gate. */
  'messaging.missed_call': { ...retrying, policy: 'short' },
  /** SPEC-1-09. One delayed job per held text; the handler re-runs the gate and sends once. */
  'messaging.held_send': { ...retrying, policy: 'short' },
  /** SPEC-6-02. Resolves a scheduled broadcast's segment and writes its recipients; no-ops unless EMAIL_BROADCASTS_ENABLED. */
  'email.broadcast.dispatch': { ...retrying, policy: 'short' },
  /** SPEC-6-02. Sends up to one batch of a broadcast, then queues the next one after the throttle delay. */
  'email.broadcast.send_batch': { ...retrying, policy: 'short' },
  /** SPEC-6-02-A15. Hourly: raises the `email.upgrade_recommended` staff alert, once per reason a day. Never buys or changes anything. */
  'email.upgrade_check': { ...retrying, policy: 'short' },
  /** KI-056. Every 15 minutes: fails sequence email steps left `queued` too long. */
  'email.stuck_queued_sweep': { ...retrying, policy: 'short' },
  /** SPEC-3-04/05/06. Hourly: expires quotes, makes date milestones due, sends the opt-in first reminder (gated, flag-off by default). */
  'money.sweep': { ...retrying, policy: 'short' },
  /** SPEC-3-08. Monthly on the 2nd: usage previews for clients with an active rule; no-ops unless USAGE_REBILL_ENABLED. */
  'rebill.close': { ...retrying, policy: 'short' },
  /** SPEC-3-09. Hourly: opens overdue cases, drafts reminders, sends approved ones through the gate (flag-off by default). */
  'collections.daily': { ...retrying, policy: 'short' },
  /** SPEC-7-05. One DNS check of one custom host. Retries 3 times; no-ops unless CUSTOM_DOMAINS_ENABLED. */
  'hosts.verify': { retryLimit: 3, retryDelay: 30, retryBackoff: true, policy: 'short' },
  /** SPEC-7-05. One TLS handshake to a verified host; requeues itself every 2 minutes, at most 10 times. */
  'hosts.probe': { retryLimit: 3, retryDelay: 30, retryBackoff: true, policy: 'short' },
  /** SPEC-7-05. Every 5 minutes: checks the hosts that are due (waiting ones often, live ones daily). */
  'hosts.sweep': { ...retrying, policy: 'short' },
  /** SPEC-7-08. Nightly 03:15 UTC: no tenantId fans out one job per tenant; with one, counts that tenant. Retry 3; no-ops unless PLATFORM_SIZE_SNAPSHOT_ENABLED. */
  'platform.size_snapshot': { retryLimit: 3, retryDelay: 60, retryBackoff: true, policy: 'short' },
  /** SPEC-7-08 section 5. One job per approved deletion request; resumes at the step it stopped on. Retry 3, then failed until a person acts. */
  'tenant.delete': { retryLimit: 3, retryDelay: 60, retryBackoff: true, policy: 'short' }
} as const satisfies Record<string, QueueDef>;

export type QueueName = keyof typeof QUEUES;
