// SPEC-O3 data viewer registry. Code, reviewed. A table is invisible unless it is listed here as
// `allow` or `redact`. `tests/guards/data-viewer-registry.test.ts` fails the build when a table in
// the schema has no entry (A-6), so every new table forces a decision: allow, redact or hidden.

export type ViewerTable = {
  decision: 'allow' | 'redact';
  label: string;
  /** Visible to a client owner for their own tenant. Otherwise Kynetic staff only. */
  clientSafe: boolean;
  /** Not-null, indexed column the list sorts by first (keyset paging uses it with `id`). */
  defaultSort: string;
  /** Not-null columns a user may sort by. */
  sortable: string[];
  /** Text columns the search box matches (ilike). */
  search?: string[];
  /** Never selected, never shown, never exported. */
  hide?: string[];
  /** Selected as a placeholder; the value never leaves the database. */
  redact?: string[];
  /** Phone or email values: masked for partners unless the owner unmasks (DN-23). */
  pii?: string[];
  /** Free text that may hold a phone or email: patterns are masked for partners. */
  piiText?: string[];
};
export type ViewerHidden = { decision: 'hidden'; reason: string };
export type ViewerEntry = ViewerTable | ViewerHidden;

const allow = (label: string, o: Omit<ViewerTable, 'decision' | 'label'>): ViewerTable => ({
  decision: 'allow',
  label,
  ...o
});
const redact = (label: string, o: Omit<ViewerTable, 'decision' | 'label'>): ViewerTable => ({
  decision: 'redact',
  label,
  ...o
});
const hidden = (reason: string): ViewerHidden => ({
  decision: 'hidden',
  reason
});

const AUTH = 'Sign-in and session data; never shown.';
const SECRET = 'Holds credentials or keys; never shown.';
const AGENCY = "Kynetic's own agency records have their own screens.";
const NO_KEY = 'No single `id` key, so keyset paging is not possible. Add a decision when needed.';
const NO_KEY_DATE = 'Rows are managed on the booking screens.';
const GLOBAL = 'Not tenant data; platform settings and catalog tables have their own screens.';

export const VIEWER_REGISTRY: Record<string, ViewerEntry> = {
  // ---- CRM records a client can see about their own business ----
  contacts: allow('Contacts', {
    clientSafe: true,
    defaultSort: 'created_at',
    sortable: ['created_at', 'updated_at', 'first_name', 'status'],
    search: ['first_name', 'last_name', 'primary_email', 'primary_phone_e164'],
    pii: ['primary_phone_e164', 'primary_email', 'phones', 'emails', 'address']
  }),
  companies: allow('Companies', {
    clientSafe: true,
    defaultSort: 'created_at',
    sortable: ['created_at', 'updated_at', 'name'],
    search: ['name', 'website'],
    pii: ['phone_e164', 'address']
  }),
  deals: allow('Deals', {
    clientSafe: true,
    defaultSort: 'created_at',
    sortable: ['created_at', 'updated_at', 'value_cents', 'title'],
    search: ['title', 'service_type']
  }),
  pipelines: allow('Pipelines', {
    clientSafe: true,
    defaultSort: 'created_at',
    sortable: ['created_at', 'name', 'position']
  }),
  pipeline_stages: allow('Pipeline stages', {
    clientSafe: true,
    defaultSort: 'position',
    sortable: ['position', 'name']
  }),
  activities: allow('Activities', {
    clientSafe: true,
    defaultSort: 'occurred_at',
    sortable: ['occurred_at', 'created_at', 'type'],
    search: ['summary'],
    piiText: ['summary']
  }),
  appointments: allow('Appointments', {
    clientSafe: true,
    defaultSort: 'starts_at',
    sortable: ['starts_at', 'created_at', 'status'],
    search: ['address'],
    pii: ['address'],
    piiText: ['notes']
  }),
  calls: allow('Calls', {
    clientSafe: true,
    defaultSort: 'started_at',
    sortable: ['started_at', 'created_at'],
    search: ['summary'],
    hide: ['recording_key', 'recording_provider_url', 'transcript_segments'],
    piiText: ['transcript', 'summary', 'flag_note']
  }),
  messages: allow('Messages', {
    clientSafe: true,
    defaultSort: 'created_at',
    sortable: ['created_at', 'status', 'channel'],
    search: ['subject', 'body'],
    pii: ['from_address', 'to_address'],
    piiText: ['body', 'subject']
  }),
  notes: allow('Notes', {
    clientSafe: true,
    defaultSort: 'created_at',
    sortable: ['created_at', 'updated_at'],
    search: ['body_text'],
    hide: ['body_json'],
    piiText: ['body_text']
  }),
  tasks: allow('Tasks', {
    clientSafe: true,
    defaultSort: 'created_at',
    sortable: ['created_at', 'updated_at', 'priority'],
    search: ['title']
  }),
  tags: allow('Tags', {
    clientSafe: true,
    defaultSort: 'created_at',
    sortable: ['created_at', 'name'],
    search: ['name']
  }),
  custom_field_defs: allow('Custom field definitions', {
    clientSafe: true,
    defaultSort: 'position',
    sortable: ['position', 'key', 'label']
  }),
  consents: allow('Consents', {
    clientSafe: true,
    defaultSort: 'captured_at',
    sortable: ['captured_at', 'created_at', 'channel'],
    hide: ['ip', 'user_agent'],
    piiText: ['captured_text']
  }),
  dnc_entries: allow('Do-not-contact list', {
    clientSafe: true,
    defaultSort: 'added_at',
    sortable: ['added_at', 'source'],
    pii: ['e164']
  }),
  email_suppressions: allow('Email suppressions', {
    clientSafe: true,
    defaultSort: 'created_at',
    sortable: ['created_at', 'updated_at', 'reason'],
    pii: ['address']
  }),
  email_stream_stats: hidden(
    'Aggregate counters with no row id; shown on the email health screen.'
  ),
  email_stream_state: hidden(
    'One row per stream with no row id; shown on the email health screen.'
  ),
  email_platform_usage: hidden(GLOBAL),
  email_sending_domains: allow('Email sending domains', {
    clientSafe: true,
    defaultSort: 'created_at',
    sortable: ['created_at', 'status', 'domain'],
    search: ['domain']
  }),
  email_senders: allow('Email senders', {
    clientSafe: true,
    defaultSort: 'from_name',
    sortable: ['from_name']
  }),
  email_soft_bounces: allow('Email soft bounces', {
    clientSafe: true,
    defaultSort: 'occurred_at',
    sortable: ['occurred_at'],
    pii: ['address']
  }),
  email_broadcasts: allow('Email broadcasts', {
    clientSafe: true,
    defaultSort: 'created_at',
    sortable: ['created_at', 'status'],
    search: ['name'],
    hide: ['body_snapshot']
  }),
  email_broadcast_recipients: allow('Email broadcast recipients', {
    clientSafe: true,
    defaultSort: 'created_at',
    sortable: ['created_at', 'status'],
    pii: ['address']
  }),
  email_templates: allow('Email templates', {
    clientSafe: true,
    defaultSort: 'updated_at',
    sortable: ['updated_at', 'name'],
    search: ['name', 'subject'],
    hide: ['blocks']
  }),
  email_clicks: allow('Email link clicks', {
    clientSafe: true,
    defaultSort: 'clicked_at',
    sortable: ['clicked_at'],
    hide: ['ip_hash', 'user_agent_class']
  }),
  contact_decisions: allow('Contact decisions', {
    clientSafe: true,
    defaultSort: 'created_at',
    sortable: ['created_at'],
    hide: ['payload_hash']
  }),
  review_requests: allow('Review requests', {
    clientSafe: true,
    defaultSort: 'requested_at',
    sortable: ['requested_at', 'status'],
    hide: ['link_token_hash']
  }),
  review_snapshots: allow('Review snapshots', {
    clientSafe: true,
    defaultSort: 'captured_on',
    sortable: ['captured_on', 'created_at']
  }),
  // SPEC-2-08 Part B, migration 1330 (T2-E). Public Google reviews as received.
  review_items: allow('Google reviews', {
    clientSafe: true,
    defaultSort: 'published_at',
    sortable: ['published_at', 'fetched_at']
  }),
  automations: allow('Automations', {
    clientSafe: true,
    hide: ['config_hash'],
    defaultSort: 'created_at',
    sortable: ['created_at', 'updated_at', 'name'],
    search: ['name']
  }),
  automation_runs: allow('Automation runs', {
    clientSafe: true,
    defaultSort: 'created_at',
    sortable: ['created_at', 'updated_at', 'status']
  }),
  client_referrals: allow('Referrals', {
    clientSafe: true,
    defaultSort: 'created_at',
    sortable: ['created_at', 'updated_at', 'status'],
    pii: ['referee_phone'],
    piiText: ['notes']
  }),
  reports: allow('Reports', {
    clientSafe: true,
    defaultSort: 'created_at',
    sortable: ['created_at', 'period_start', 'status'],
    hide: ['storage_key']
  }),
  import_batches: allow('Imports', {
    clientSafe: true,
    defaultSort: 'created_at',
    sortable: ['created_at', 'status'],
    hide: ['file_key', 'file_sha256']
  }),
  runs: allow('Runs', {
    clientSafe: true, // RLS narrows a client to client-safe kinds
    defaultSort: 'started_at',
    sortable: ['started_at', 'status', 'kind'],
    search: ['kind']
  }),
  services: allow('Services', {
    clientSafe: true,
    defaultSort: 'created_at',
    sortable: ['created_at', 'name', 'sort'],
    search: ['name']
  }),
  resources: allow('Resources', {
    clientSafe: true,
    defaultSort: 'created_at',
    sortable: ['created_at', 'name'],
    search: ['name']
  }),
  appointment_reminders: allow('Appointment reminders', {
    clientSafe: true,
    defaultSort: 'due_at',
    sortable: ['due_at', 'created_at', 'status']
  }),
  availability_rules: allow('Availability rules', {
    clientSafe: true,
    defaultSort: 'created_at',
    sortable: ['created_at', 'weekday']
  }),
  availability_exceptions: hidden(NO_KEY_DATE),
  booking_links: hidden(SECRET),
  // ---- T2-B: public booking page ----
  booking_page_settings: hidden(NO_KEY),
  booking_submissions: hidden(
    'Holds hashed visitor network and browser identifiers; staff see the booking itself.'
  ),
  // ---- T2-D: staff calendar busy time (SPEC-2-05) ----
  external_calendar_connections: hidden(
    "Staff members' calendar account links and sync state; the token itself lives in tenant_secrets."
  ),
  external_busy_blocks: hidden(
    "Copies of staff members' private calendar busy times; shown only as blocked time, never as records."
  ),
  // ---- T5-A: forms and consent capture ----
  forms: allow('Forms', {
    clientSafe: true,
    defaultSort: 'created_at',
    sortable: ['created_at', 'name', 'status']
  }),
  form_versions: hidden('Immutable form definitions; shown on the form screen.'),
  consent_wordings: allow('Consent wordings', {
    clientSafe: true,
    defaultSort: 'created_at',
    sortable: ['created_at', 'key', 'version']
  }),
  form_submissions: hidden(
    'Holds visitor-typed values and network identifiers; shown on the submissions screen.'
  ),
  quote_calculators: hidden('Calculator pricing settings; shown on the calculator screen.'),
  quote_calculator_leads: hidden(
    'Visitor-typed inputs and network identifiers; shown with the lead they created.'
  ),
  form_files: hidden(
    'Files from strangers; opened only through the five-minute link after the safety check (SPEC-5-06).'
  ),
  // ---- T5-B: surveys, landing pages, public surface checks ----
  survey_templates: allow('Survey templates', {
    clientSafe: true,
    defaultSort: 'created_at',
    sortable: ['created_at', 'name', 'status']
  }),
  survey_template_versions: hidden('Immutable survey questions; shown on the survey screen.'),
  survey_invitations: hidden(SECRET),
  survey_responses: hidden(
    'Customer answers tied to a contact; shown on the survey results screen.'
  ),
  survey_answers: hidden('Free-text customer answers; shown on the survey results screen.'),
  landing_pages: allow('Landing pages', {
    clientSafe: true,
    defaultSort: 'created_at',
    sortable: ['created_at', 'name', 'status']
  }),
  landing_page_versions: hidden('Immutable page content; shown on the page editor.'),
  page_assets: hidden('Storage keys; shown on the page editor.'),
  page_check_results: hidden('Check results; shown on the page checks panel.'),
  seo_checklist_items: hidden('SEO checklist; shown on the SEO screen.'),
  seo_keywords: hidden('Tracked SEO keywords; shown on the SEO screen.'),
  seo_rank_snapshots: hidden('SEO rank checks; shown on the SEO screen and reports.'),
  seo_citations: hidden('Directory listing checks; shown on the SEO screen.'),
  seo_reports: hidden('Monthly SEO reports; shown on the SEO screen.'),
  payment_connections: hidden('Which payment processor a client uses; secrets are never shown.'),
  a2p_brand_tracking: hidden('A2P brand and campaign status; shown on the client page and setup.'),
  receptionist_settings: hidden('AI receptionist settings; shown on the receptionist screen.'),
  receptionist_calls: hidden('Caller numbers and call outcomes; shown on the receptionist screen.'),
  receptionist_transcript_lines: hidden(
    'Caller speech, word for word; shown on the call transcript only.'
  ),
  page_check_waivers: hidden('Admin waivers of one failing check; shown on the page checks panel.'),
  // ---- T3-A: money (ledger, billing, webhook replays). Money has its own screens; none is browsable here ----
  ledger_transactions: hidden(
    'Append-only money ledger; shown on the Money screens, never in the viewer.'
  ),
  ledger_entries: hidden(
    'Append-only money ledger; shown on the Money screens, never in the viewer.'
  ),
  processor_balance_txns: hidden(
    'Processor report rows used for reconciliation; Money screens only.'
  ),
  reconciliation_runs: hidden('Reconciliation results; shown on the Money screens.'),
  reconciliation_lines: hidden('Reconciliation results; shown on the Money screens.'),
  billing_plans: hidden("Kynetic's own billing of a client; admin billing screens only."),
  billing_subscriptions: hidden("Kynetic's own billing of a client; admin billing screens only."),
  billing_invoices: hidden("Kynetic's own billing of a client; admin billing screens only."),
  billing_actions: hidden("Kynetic's own billing of a client; admin billing screens only."),
  doc_counters: hidden('Gapless number counters; no id key.'),
  quotes: hidden('Quotes; shown on the Quotes screens.'),
  quote_lines: hidden('Quote lines; shown on the Quotes screens.'),
  quote_links: hidden(SECRET),
  quote_acceptances: hidden('Append-only acceptance evidence; shown on the Quotes screens.'),
  quote_views: hidden('Customer view log; shown on the Quotes screens.'),
  invoices: hidden('Invoices; shown on the Money screens.'),
  invoice_lines: hidden('Invoice lines; shown on the Money screens.'),
  payments: hidden('Payments; shown on the Money screens.'),
  refunds: hidden('Refunds; shown on the Money screens.'),
  invoice_deliveries: hidden('Delivery log; shown on the Money screens.'),
  invoice_views: hidden('Customer view log; shown on the Money screens.'),
  invoice_links: hidden(SECRET),
  payment_schedules: hidden('Deposit and milestone schedules; shown on the Money screens.'),
  schedule_milestones: hidden('Schedule milestones; shown on the Money screens.'),
  webhook_replays: hidden('Admin replay audit rows; Operations screen only.'),
  // ---- T3-E: usage rebilling, collections, tax settings ----
  rebill_rules: hidden("Kynetic's own billing of a client; admin rebill screens only."),
  rebill_runs: hidden("Kynetic's own billing of a client; admin rebill screens only."),
  rebill_lines: hidden("Kynetic's own billing of a client; admin rebill screens only."),
  collection_policies: hidden(
    'One row per client, keyed by tenant; edited on its settings screen.'
  ),
  collection_cases: hidden('Overdue invoice cases; shown on the collections screen.'),
  collection_actions: hidden(
    'Reminder drafts with customer message text; shown on the collections screen.'
  ),
  referral_request_settings: hidden(
    'One row per client, keyed by tenant; edited on the referral requests screen.'
  ),
  referral_audience: hidden(
    'Contacts marked as happy past clients; shown on the referral requests screen.'
  ),
  referral_requests: hidden(
    'Referral asks and their send state; shown on the referral requests screen.'
  ),
  tenant_tax_settings: hidden(
    'One row per client, keyed by tenant; may hold a tax id; edited on Settings, Tax.'
  ),
  // ---- T1-D: messaging autonomy, held sends, missed-call text-back, recording policy ----
  tenant_autonomy_settings: hidden(
    'One row per client, keyed by tenant; edited on its settings screen.'
  ),
  tenant_quiet_hours: hidden('One row per client, keyed by tenant; edited on its settings screen.'),
  tenant_missed_call_settings: hidden(
    'One row per client, keyed by tenant; edited on its settings screen.'
  ),
  tenant_recording_policy: hidden(
    'One row per client, keyed by tenant; edited on its settings screen.'
  ),
  tenant_recording_policy_history: allow('Recording policy history', {
    clientSafe: false,
    defaultSort: 'changed_at',
    sortable: ['changed_at', 'disclosure_version']
  }),
  held_sends: redact('Held texts', {
    clientSafe: true,
    defaultSort: 'created_at',
    sortable: ['created_at', 'release_at', 'status'],
    redact: ['body']
  }),
  missed_call_textbacks: allow('Missed-call texts', {
    clientSafe: true,
    defaultSort: 'created_at',
    sortable: ['created_at', 'scheduled_for', 'status'],
    pii: ['caller_e164']
  }),
  tenant_hosts: hidden('Domain verification tokens; has its own screen.'),
  a2p_registrations: hidden('Carrier registration data; has its own screen.'),
  tenant_sms_accounts: hidden('Provider account ids; has its own screen.'),
  tenant_messaging_settings: hidden(NO_KEY),
  messaging_rates: hidden(GLOBAL),
  booking_followup_settings: hidden(NO_KEY),
  booking_reminder_settings: hidden(NO_KEY),
  estimate_reminder_settings: hidden(NO_KEY),
  estimate_reminders: hidden(NO_KEY),
  service_resources: hidden(NO_KEY),
  // ---- Platform detail: staff only ----
  run_steps: redact('Run steps', {
    clientSafe: false,
    defaultSort: 'started_at',
    sortable: ['started_at', 'status'],
    redact: ['input', 'output'] // already redacted at write time; the viewer shows shape only
  }),
  webhook_events: redact('Webhook events', {
    clientSafe: false,
    defaultSort: 'received_at',
    sortable: ['received_at', 'source'],
    redact: ['payload']
  }),
  llm_usage: allow('LLM usage', {
    clientSafe: false,
    defaultSort: 'created_at',
    sortable: ['created_at', 'model']
  }),
  llm_audit: redact('LLM audit', {
    clientSafe: false,
    defaultSort: 'created_at',
    sortable: ['created_at', 'task'],
    redact: ['prompt', 'output']
  }),
  integrations: allow('Integrations', {
    clientSafe: false,
    defaultSort: 'id',
    sortable: ['id', 'kind', 'status']
  }),

  review_profiles: hidden(NO_KEY),
  review_settings: hidden(NO_KEY),

  // ---- Hidden ----
  audit_log: hidden('Append-only; read only through audit_search and the History tab.'),
  accounts: hidden(AUTH),
  sessions: hidden(AUTH),
  verifications: hidden(AUTH),
  two_factors: hidden(SECRET),
  users: hidden('People records have their own screens; contains sign-in fields.'),
  terms_acceptances: hidden(AUTH),
  tenant_secrets: hidden(SECRET),
  admin_api_keys: hidden(SECRET),
  service_tokens: hidden(SECRET),
  service_idempotency: hidden('Stored API responses; may hold anything.'),
  invitations: hidden(SECRET),
  rate_limits: hidden(GLOBAL),
  worker_heartbeats: hidden(GLOBAL),
  platform_settings: hidden(GLOBAL),
  service_api_control: hidden(GLOBAL),
  module_catalog: hidden(GLOBAL),
  module_prices: hidden(GLOBAL),
  automation_templates: hidden(GLOBAL),
  backup_runs: hidden(GLOBAL),
  approvals: hidden(
    'Pending approvals have their own inbox; payloads are not shown as table rows.'
  ),
  agent_runs: hidden(
    'Agent runs have their own run screens; inputs and outputs may hold anything.'
  ),
  agent_steps: hidden(
    'Agent step transcripts hold model text and tool results; read on the run screen.'
  ),
  eval_reports: hidden(GLOBAL),
  recipe_approvals: hidden(GLOBAL),
  event_hook_deliveries: hidden(
    'Delivery log of event pushes to n8n; read on the run screens, not as a table.'
  ),
  staff_notifications: hidden('Staff inbox; has its own screen.'),
  notifications: hidden('Per-user inbox; has its own screen.'),
  notification_preferences: hidden('Per-user setting; has its own screen.'),
  data_viewer_views: hidden('Viewer preferences; not business data.'),
  memberships: hidden('Access control; has its own screens.'),
  impersonation_sessions: hidden('Security record; shown through the audit log.'),
  tenants: hidden('Tenant settings have their own screens.'),
  tenant_modules: hidden(NO_KEY),
  tenant_billing: hidden(NO_KEY),
  tenant_billing_modules: hidden('Billing has its own screens.'),
  tenant_documents: hidden('Files are shown through the files viewer (O-5).'),
  tenant_exports: hidden('Export files are shown through the files viewer (O-5).'),
  onboarding_steps: hidden('Has its own screen.'),
  metrics_daily: hidden(NO_KEY),
  usage_daily: hidden(NO_KEY),
  deal_contacts: hidden(NO_KEY),
  note_mentions: hidden(NO_KEY),
  client_lifecycle: hidden(NO_KEY),
  client_engagement_terms: hidden(NO_KEY),
  run_links: hidden(NO_KEY),
  alex_configs: hidden(NO_KEY),
  alex_prompts: hidden('Prompt text is edited on its own screen.'),
  account_templates: hidden('Platform templates; own screen.'),
  automation_steps: hidden('Part of the automation editor.'),
  automation_versions: hidden('Part of the automation editor.'),
  call_ai_summaries: hidden('Shown with the call.'),
  call_result_receipts: hidden('Idempotency ledger; not for viewing.'),
  ai_message_drafts: hidden('Drafts have their own screen.'),
  lead_briefs: hidden('Shown with the contact.'),
  lead_brief_facts: hidden('Shown with the contact.'),
  reactivation_batches: hidden('Has its own screen.'),
  import_batch_records: hidden('Undo bookkeeping for imports.'),
  presence_items: hidden('Has its own screen.'),
  phone_numbers: hidden('Has its own screen; provider ids.'),
  support_requests: hidden('Support has its own screens.'),
  support_request_messages: hidden('Support has its own screens.'),
  // Phase 1 messaging tables: managed on the inbox and messaging settings screens.
  message_templates: hidden('Managed on the inbox screen.'),
  thread_assignments: hidden('Managed on the inbox screen.'),
  system_requests: hidden('Has its own screen.'),
  client_build_systems: hidden('Has its own screen.'),
  client_phase_map: hidden('Shown on the client build page.'),
  client_tool_connections: hidden('Has its own screen: Connected tools.'),
  client_allowed_tools: hidden('Has its own screen: Connected tools.'),
  tool_catalog_snapshot: hidden('Platform-level catalog, no tenant_id.'),
  tool_call_usage: hidden('Counter for the daily tool-call cap.'),
  // Phase 6 field mode: customer photos, signatures and notes have their own screens, not the generic viewer.
  field_notes: hidden('Has its own screen: Field mode.'),
  field_photos: hidden('Has its own screen: Field mode. Customer property photos.'),
  field_signoffs: hidden('Has its own screen: Field mode. Signatures.'),
  demo_seed_records: hidden('Seed ledger.'),
  archive_attachments: hidden('Read-only archive; has its own screens.'),
  archive_notes: hidden('Read-only archive; has its own screens.'),
  archive_records: hidden('Read-only archive; has its own screens.'),
  archive_tasks: hidden('Read-only archive; has its own screens.'),
  agency_alerts: hidden(AGENCY),
  agency_billing_events: hidden(AGENCY),
  agency_call_attempts: hidden(AGENCY),
  agency_campaign_history: hidden(AGENCY),
  agency_campaign_leads: hidden(AGENCY),
  agency_campaign_progress: hidden(AGENCY),
  agency_campaigns: hidden(AGENCY),
  agency_case_studies: hidden(AGENCY),
  agency_contracts: hidden(AGENCY),
  agency_deal_terms: hidden(AGENCY),
  agency_dm_logs: hidden(AGENCY),
  agency_dunning_drafts: hidden(AGENCY),
  agency_expenses: hidden(AGENCY),
  agency_invoice_drafts: hidden(AGENCY),
  agency_message_drafts: hidden(AGENCY),
  agency_ops_settings: hidden(AGENCY),
  agency_proposals: hidden(AGENCY),
  agency_prospects: hidden(AGENCY),
  agency_audit_inputs: hidden(AGENCY),
  agency_referrals: hidden(AGENCY),
  agency_revenue_entries: hidden(AGENCY),
  agency_workspaces: hidden(AGENCY),
  pricing_catalog_items: hidden(AGENCY),
  pricing_settings: hidden(AGENCY),
  founder_clients: hidden(AGENCY),
  pricing_value_assumptions: hidden(AGENCY),
  tenant_size_snapshots: hidden('Platform size counts; shown on the admin Database size screen.'),
  tenant_deletion_requests: hidden('Platform deletion log; staff only, no tenant access.'),
  scale_test_runs: hidden('Load-test run metrics; platform data with no client rows.'),
  territories: hidden('Territory claims; platform data read only through staff functions.'),
  territory_settings: hidden('Territory radius settings; platform data, staff only.'),
  demo_clients: hidden('Demo generator prospects; platform data, staff only. Not client data.'),
  demo_views: hidden('Demo generator share-link views; platform data, staff only.'),
  demo_build_jobs: hidden('Demo generator build queue; platform data, staff only.'),
  demo_notifications: hidden('Demo generator in-app notices; platform data, staff only.'),
  problem_scans: hidden(
    'Problem scan results for prospects; platform data, staff only. Not client data.'
  )
};

/** Names a column must never reach a viewer under. Allowed tables must hide or redact each match. */
export const SENSITIVE_COLUMN =
  /(password|secret|(^|_)token($|_)|key_hash|ciphertext|nonce|backup_codes|_hash$|^ip$|ip_address|user_agent|(storage|file|offsite|recording|api|signing|private)_key)/;

/** Table names that have no registry decision. The guard test fails the build when this is not empty. */
export function undecidedTables(tableNames: string[]): string[] {
  return tableNames.filter((t) => !(t in VIEWER_REGISTRY));
}
