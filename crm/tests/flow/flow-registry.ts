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
  ki: 'KI-048',
  why
});
const NT = (id: string, why: string): FlowRow => ({
  id,
  status: 'BROKEN',
  ki: 'KI-049',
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
  P('C6', 'm7-module-acceptance', 'F-81: missed-call text-back sends one fake SMS'),
  P('D1', 'service-api-appointments', 'book'),
  P('D2', 'booking-engine', 'SPEC-2-01-A6 slot list honours'),
  {
    id: 'D3',
    status: 'OFF',
    flag: 'CALCOM_SYNC_ENABLED',
    proof: I('calendar-sync'),
    title: 'sync'
  },
  P('D4', 'public-booking', 'SPEC-2-02-A2 a submit creates one contact'),
  P('D5', 'booking-reminders', 'a due reminder sends one text'),
  P('D6', 'booking-links', 'manage link reschedule and cancel'),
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
  P('G1', 'agency-billing', 'immutable invoice snapshots'),
  P('G2', '../flow/invoice-payment', 'SPEC-3-05-A2: issue, send (stub), pay'),
  P('G3', '../flow/quote-to-invoice', 'SPEC-3-04-A5: draft, send (stub)'),
  P('G4', 'batch-3-ops', 'rolls usage up for one tenant'),
  P('G5', 'outbound-gate', 'spend'),
  P('H1', 'tenant-schedules', 'metrics'),
  P('H2', 'tenant-schedules', 'enqueues the monthly report'),
  {
    id: 'H3',
    status: 'OFF',
    flag: 'CLIENT_EMAIL_ENABLED',
    proof: I('service-api-reports-usage'),
    title: 'report'
  },
  P('H4', 'batch-3-ops', 'does not email the digest'),
  P('I1', 'admin-onboarding', 'creates tenant, invite'),
  P('I2', 'build-stages', 'stage'),
  P('I3', 'admin-onboarding', 'single-use token'),
  P('I4', 'modules', 'module'),
  P('I5', 'account-templates', 'template'),
  P('I6', 'batch-3-ops', 'offboards once, stops sends'),
  P('J1', 'backups-m8b', 'backup'),
  P('J2', 'monitoring', 'alert'),
  P('J3', 'offboarding-export-s122', 'SPEC-7-11-A5 skips a client under legal hold'),
  P('J4', 'rate-limit', 'purges expired counters only'),
  P('J5', 'service-token-owner', 'token'),
  NT('L1', 'sourcing tools live outside main; no import into agency_prospects'),
  P('L2', 'prospects-seed', 'prospect'),
  P('L3', 'agency-dialer', 'dial'),
  P('L4', 'agency-audit-inputs', 'SPEC-PR-11-A1/A2: a prospect holds several saved versions'),
  P('L5', 'proposals-m17', 'proposal'),
  P('L6', 'agency-today-kpis', 'L6'),
  P('L7', 'batch-4', 'contract'),
  P('L8', '../flow/milestone-on-stage', 'SPEC-3-06-A3 and A4'),
  P('L9', 'build-stages', 'stage'),
  P('L10', 'batch-3-ops', 'sends weekly numbers that match the dashboard'),
  P('L11', 'agency-billing', 'dunning'),
  P('L12', 'agency-money', 'revenue'),
  P('L13', 'service-api-reviews-referrals', 'referral'),
  P('L14', 'admin-today', 'today')
];
