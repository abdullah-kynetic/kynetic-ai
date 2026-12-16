// P0-01 ground truth for docs/saas/INFORMATION-FLOW-MAP.md. One entry per flow row.
// PROVEN: a named existing or new test exercises the row (file + test title fragment).
// BROKEN: has a KI id in docs/known-issues.md (not built, or built without a conformance test).
// OFF: behind a named flag that is off.
export type FlowRow =
  | { id: string; status: 'PROVEN'; proof: string; title: string }
  | { id: string; status: 'BROKEN'; ki: string; why: string }
  | { id: string; status: 'OFF'; flag: string; proof?: string; title?: string };

const I = (f: string) => `tests/integration/${f}.test.ts`;
const P = (id: string, f: string, title: string): FlowRow => ({
  id,
  status: 'PROVEN',
  proof: I(f),
  title
});
const NB = (id: string, why: string): FlowRow => ({
  id,
  status: 'BROKEN',
  ki: 'KI-045',
  why
});
const NT = (id: string, why: string): FlowRow => ({
  id,
  status: 'BROKEN',
  ki: 'KI-046',
  why
});

export const FLOW_ROWS: FlowRow[] = [
  P('A1', 'lead-intake', 'signature'),
  P('A2', 'lead-intake', 'lead.created'),
  {
    id: 'A3',
    status: 'OFF',
    flag: 'OUTBOUND_ENABLED',
    proof: I('outbound-call'),
    title: 'lead'
  },
  P('A4', 'outbound-gate', 'blocked'),
  {
    id: 'A5',
    status: 'OFF',
    flag: 'OUTBOUND_ENABLED',
    proof: I('followup-gating'),
    title: 'gate'
  },
  P('A6', 'notifications-m7-04', 'notification'),
  P('B1', 'webhook-signatures', 'signature'),
  P('B2', 'call-end', 'call'),
  P('B3', 'call-results-m13', 'outcome'),
  {
    id: 'B4',
    status: 'BROKEN',
    ki: 'KI-002',
    why: 'TCPA emergency branch opt-out gap, waiting on counsel'
  },
  P('B5', 'call-detail', 'flag'),
  {
    id: 'C1',
    status: 'OFF',
    flag: 'OUTBOUND_ENABLED',
    proof: I('twilio-sms'),
    title: 'send'
  },
  P('C2', 'twilio-sms', 'status'),
  P('C3', 'twilio-sms', 'inbound'),
  P('C4', 'twilio-sms', 'STOP'),
  NB('C5', 'number purchase, per-client numbers and registration not built (Phase 1)'),
  NB('C6', 'missed-call text-back not built as a flow (Phase 1)'),
  P('D1', 'service-api-appointments', 'book'),
  NT('D2', 'availability logic has no dedicated conformance test'),
  {
    id: 'D3',
    status: 'OFF',
    flag: 'CALCOM_SYNC_ENABLED',
    proof: I('calendar-sync'),
    title: 'sync'
  },
  NB('D4', 'public booking page not built (Phase 2)'),
  NB('D5', 'confirmations and reminders not built as a flow (Phase 2)'),
  NT('D6', 'reschedule and cancel have no customer-facing link and no flow test'),
  {
    id: 'E1',
    status: 'OFF',
    flag: 'REVIEW_REQUESTS_ENABLED',
    proof: I('p3-review-requests'),
    title: 'flag'
  },
  {
    id: 'E2',
    status: 'OFF',
    flag: 'REVIEW_REQUESTS_ENABLED',
    proof: I('p3-review-requests'),
    title: 'send'
  },
  P('E3', 'p3-review-requests', 'sends a text through the gate'),
  NB('E4', 'Google Business Profile review feed not built (Phase 2)'),
  P('F1', 'followup-gating', 'gate'),
  P('F2', 'task-due', 'due'),
  P('F3', 'automation-editing', 'edit'),
  NB('F4', 'non-SMS automation actions not built (Phase 4)'),
  NT('G1', 'manual invoice drafts have no flow test'),
  NB('G2', 'client payment to Kynetic not built, no Stripe path (Phase 3)'),
  NB('G3', 'tenant quotes, invoices and deposits not built (Phase 3)'),
  NT('G4', 'usage metering rollup has no flow test'),
  P('G5', 'outbound-gate', 'spend'),
  P('H1', 'tenant-schedules', 'metrics'),
  NT('H2', 'monthly report has no flow test'),
  {
    id: 'H3',
    status: 'OFF',
    flag: 'CLIENT_EMAIL_ENABLED',
    proof: I('service-api-reports-usage'),
    title: 'report'
  },
  NT('H4', 'admin digest has no flow test'),
  P('I1', 'admin-onboarding', 'creates tenant, invite'),
  P('I2', 'build-stages', 'stage'),
  NT('I3', 'owner invite link and expiry have no flow test'),
  P('I4', 'modules', 'module'),
  P('I5', 'account-templates', 'template'),
  NT('I6', 'suspend and offboard have no flow test; client-lifecycle test covers stages only'),
  P('J1', 'backups-m8b', 'backup'),
  P('J2', 'monitoring', 'alert'),
  NT('J3', 'retention purge has no flow test (KI-043 retention test fails)'),
  NT('J4', 'rate-limit counter cleanup has no flow test'),
  P('J5', 'service-token-owner', 'token'),
  NT('L1', 'sourcing tools live outside main; no import into agency_prospects'),
  P('L2', 'prospects-seed', 'prospect'),
  P('L3', 'agency-dialer', 'dial'),
  NT('L4', 'audit call notes have no flow test; no recording'),
  P('L5', 'proposals-m17', 'proposal'),
  NT('L6', 'close call stage move has no flow test'),
  P('L7', 'batch-4', 'contract'),
  NB('L8', 'setup payment collection not built (Phase 3)'),
  P('L9', 'build-stages', 'stage'),
  NT('L10', 'client success loop has no agency flow test'),
  P('L11', 'agency-billing', 'dunning'),
  P('L12', 'agency-money', 'revenue'),
  P('L13', 'service-api-reviews-referrals', 'referral'),
  P('L14', 'admin-today', 'today')
];
