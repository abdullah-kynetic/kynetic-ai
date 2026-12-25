import {
  registerEstimateReminderSubscribers,
  registerEstimateReminderWorker,
  scheduleEstimateReminders
} from './estimate-reminders';
import { registerMoneySubscribers, registerMoneyWorker, scheduleMoneySweep } from './invoices';
import { registerRebillWorker, scheduleRebillClose } from './billing/rebill';
import { registerCollectionsWorker, scheduleCollections } from './collections/jobs';
import { registerAgencyAuditBookedSubscriber } from './agency/audit-booked';
import { registerOutboundCallSubscriber, registerOutboundCallWorker } from './calls';
import { getEnv } from './env';
import { wireEmail } from './email/wire';
import { wireLlm } from './llm/wire';
import { registerEventWorkers } from './events';
import { stopJobs } from './jobs';
import { registerAgencyDigestWorker } from './agency/ops';
import { registerAgencyMaintenanceWorker } from './agency/scheduling';
import { registerNotificationEmailWorker } from './notifications';
import { registerLeadProcessor } from './leads';
import { registerResendProcessor } from './email';
import { registerWebhookWorker } from './webhooks';
import { registerTaskDueWorker } from './tasks';
import { registerReviewAutoSubscriber } from './reviews';
import { registerReferralSendWorker } from './referral-requests';
import {
  registerAppointmentSubscriber,
  registerBookingReminderSubscribers,
  registerBookingReminderWorker,
  registerCalendarReconcileWorker,
  registerCalendarSyncSubscribers,
  scheduleBookingReminders,
  scheduleCalendarReconcile
} from './appointments';
import { registerMetricsWorker } from './metrics';
import { registerCalendarPullWorker, scheduleCalendarPull } from './external-calendar';
import {
  registerAutomationSubscribers,
  registerAutomationWorker,
  registerStageRuleSubscribers,
  registerAfterHoursSubscriber,
  registerMissedCallTextbackSubscriber
} from './automations';
import { registerReportReadyEmail, registerReportWorker } from './reports';
import { registerRetentionWorker, scheduleRetentionPurge } from './retention/purge';
import { registerScheduleWorkers, scheduleTenantJobs } from './schedules';
import { registerUsageWorker } from './usage';
import {
  registerReviewSendWorker,
  registerReviewsPullWorker,
  scheduleReviewsPull
} from './reviews';
import { registerBroadcastWorkers } from './email/broadcast-jobs';
import { registerWeeklyEmailWorker } from './reports/weekly-email';
import { publishAdminDigest } from './admin/alerts';
import { runMonitoringCheck } from './monitoring/run';
import { registerTenantExportWorker } from './admin/tenant-export';
import { purgeExpiredRateLimits, RATE_LIMIT_PURGE_CRON } from './security/rate-limit';
import { getWorkerDb } from './db/client';
import { purgeServiceIdempotency } from './service-auth';
import { registerN8nEventSubscribers } from './integrations/n8n';
import { registerWorker, scheduleRecurring } from './jobs';
import { getSmsProvider, reconcileAllTenants } from './messaging';
import { registerRunsWorkers, scheduleRunsJobs } from './runs/schedules';
import { registerApprovalWorkers, scheduleApprovalJobs } from './approvals/schedules';
import { registerAgentWorkers } from './agents/jobs';
import { registerToolsHealthWorker, scheduleToolsHealth } from './tool-connections/health';
import { registerPublicAuditWorker, schedulePublicAudit } from './pages/audit';
import { handleBackupJob, type BackupJob } from './admin/backups';
import { startWorkerHeartbeat } from './worker-heartbeat';
import { processMissedCall } from './missed-call/service';
import { releaseHeldSend } from './held-sends/service';
import { registerProviderProcessors } from './worker-boot';
import { scanFormFile } from './forms/files';
import { runQueuedScan } from './problem-scan/store';
import { registerHostWorkers, scheduleHostsSweep } from './hosts/verify';
import { registerSizeSnapshotWorker, scheduleSizeSnapshot } from './platform/size';
import { registerTenantDeleteWorker } from './platform/delete';

// Worker entry (kynetic_worker). Feature milestones register their subscribers and webhook
// processors before this point; the fan-out workers below deliver to them.
registerReportReadyEmail();
wireEmail(getEnv());
wireLlm(getEnv());
registerLeadProcessor();
registerOutboundCallSubscriber();
// A missing provider key skips that provider's webhook processor instead of stopping the worker.
registerProviderProcessors();
await registerEventWorkers();
registerResendProcessor();
await registerWebhookWorker();
await registerOutboundCallWorker();
await registerNotificationEmailWorker();
await registerTaskDueWorker();
registerAppointmentSubscriber();
registerBookingReminderSubscribers();
registerEstimateReminderSubscribers();
registerAgencyAuditBookedSubscriber();
await registerBookingReminderWorker();
await registerEstimateReminderWorker();
await registerMoneyWorker();
await registerRebillWorker();
await registerCollectionsWorker();
registerReviewAutoSubscriber();
registerMoneySubscribers();
registerCalendarSyncSubscribers();
await registerCalendarReconcileWorker();
await registerCalendarPullWorker();
await registerReviewsPullWorker();
await registerMetricsWorker();
await registerAgencyMaintenanceWorker();
await registerAgencyDigestWorker();
registerAutomationSubscribers();
registerStageRuleSubscribers();
registerAfterHoursSubscriber();
registerMissedCallTextbackSubscriber();
registerN8nEventSubscribers();
await registerWorker<BackupJob>('backup.run', handleBackupJob);
await scheduleRecurring(
  'worker',
  'backup.run',
  '0 2 * * *',
  { kind: 'nightly' },
  'encrypted-backup-nightly'
);
await scheduleRecurring(
  'worker',
  'backup.run',
  '0 3 1 * *',
  { kind: 'restore_test' },
  'encrypted-backup-monthly-restore'
);
if (getEnv().CALCOM_SYNC_ENABLED) await scheduleCalendarReconcile();
if (getEnv().GOOGLE_CALENDAR_SYNC_ENABLED) await scheduleCalendarPull();
if (getEnv().GBP_FEED_ENABLED) await scheduleReviewsPull();
if (getEnv().BOOKING_REMINDERS_ENABLED) await scheduleBookingReminders();
if (getEnv().ESTIMATE_REMINDERS_ENABLED) await scheduleEstimateReminders();
await scheduleMoneySweep();
if (getEnv().USAGE_REBILL_ENABLED) await scheduleRebillClose();
await scheduleCollections();
await registerAutomationWorker();
await registerReportWorker();
await registerScheduleWorkers();
await registerRetentionWorker();
await registerUsageWorker();
await registerWeeklyEmailWorker();
await registerReviewSendWorker();
await registerReferralSendWorker();
await registerBroadcastWorkers();
await registerTenantExportWorker();
await registerWorker('admin.digest', async () => {
  await publishAdminDigest();
});
// SPEC-5-06: one malware check per form file; the handler marks scan_failed on its last try.
await registerWorker<{ tenantId: string; fileId: string }>('formfile.scan', (data, job) =>
  scanFormFile(data, job)
);
// Problem scan: one free passive scan per job (the handler no-ops with PROBLEM_SCAN_ENABLED off).
await registerWorker<{ scanId: string }>('problemscan.run', (data) => runQueuedScan(data));
await registerWorker('monitor.check', async () => {
  await runMonitoringCheck();
});
await registerWorker('security.rate_limit_purge', async () => {
  await purgeExpiredRateLimits(getWorkerDb());
  await purgeServiceIdempotency(getWorkerDb());
});
await scheduleTenantJobs();
await scheduleRetentionPurge();
await registerRunsWorkers();
await scheduleRunsJobs();
await registerApprovalWorkers();
await scheduleApprovalJobs();
// SPEC-4-07: agent runs, and resuming them when their approvals are decided.
await registerAgentWorkers();
// SPEC-COMP section 6 (T4-B2): hourly provider check of active tool connections.
await registerToolsHealthWorker();
await scheduleToolsHealth();
// SPEC-5-07: weekly re-check of live landing pages (flag off by default, P0-11).
await registerPublicAuditWorker();
if (getEnv().PUBLIC_AUDIT_ENABLED) await schedulePublicAudit();
// SPEC-7-05 (T7-A): custom domain DNS checks and certificate probes. No-op while the flag is off.
await registerHostWorkers();
await scheduleHostsSweep();
// SPEC-7-08 (T7-B): nightly DB size per client snapshot. No-op while the flag is off.
await registerSizeSnapshotWorker();
await registerTenantDeleteWorker();
await scheduleSizeSnapshot();
await scheduleRecurring(
  'worker',
  'admin.digest',
  '0 8 * * *',
  {},
  'admin-daily-digest',
  'America/Los_Angeles'
);
await scheduleRecurring('worker', 'monitor.check', '*/5 * * * *', {}, 'monitor-check-5min');
// SPEC-1-05 A6: resolve texts stuck in `sent` (no-op when the provider cannot report status).
await registerWorker('messaging.reconcile', async () => {
  await reconcileAllTenants({ provider: getSmsProvider() });
});
await scheduleRecurring(
  'worker',
  'messaging.reconcile',
  '*/15 * * * *',
  {},
  'messaging-reconcile-15min'
);
await scheduleRecurring(
  'worker',
  'security.rate_limit_purge',
  RATE_LIMIT_PURGE_CRON,
  {},
  'rate-limit-purge-hourly'
);
// SPEC-1-08 and SPEC-1-09 (T1-D): delayed missed-call texts and held texts. Both re-run the gate when they fire.
await registerWorker<{ tenantId: string; rowId: string }>('messaging.missed_call', async (d) => {
  await processMissedCall({ tenantId: d.tenantId, role: 'system' }, d.rowId, {
    db: getWorkerDb(),
    provider: getSmsProvider()
  });
});
await registerWorker<{ tenantId: string; heldId: string }>('messaging.held_send', async (d) => {
  await releaseHeldSend({ tenantId: d.tenantId, role: 'system' }, d.heldId, {
    db: getWorkerDb(),
    provider: getSmsProvider()
  });
});
// /api/health reads this beat; it goes 503 if the worker stops beating (P0-3).
const stopHeartbeat = startWorkerHeartbeat(getWorkerDb());
console.log(JSON.stringify({ level: 'info', msg: 'worker started' }));

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    stopHeartbeat();
    void stopJobs().finally(() => process.exit(0));
  });
}
