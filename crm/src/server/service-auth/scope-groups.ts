import { SERVICE_TOKEN_SCOPES } from './scopes';

type ServiceTokenScope = (typeof SERVICE_TOKEN_SCOPES)[number];

/** Plain-language groups for the owner's tick-box page. Every scope sits in exactly one group. */
export const SCOPE_GROUPS: {
  id: string;
  label: string;
  hint: string;
  scopes: ServiceTokenScope[];
}[] = [
  {
    id: 'contacts',
    label: 'Contacts and leads',
    hint: 'See people, add a new lead, record a contact decision.',
    scopes: [
      'contacts:read',
      'contacts:write',
      'contacts:delete',
      'contacts:export',
      'create-contact',
      'contact-decisions:write',
      'contact-policy:read'
    ]
  },
  {
    id: 'companies',
    label: 'Companies',
    hint: 'See companies and their contacts and deals, add or edit a company.',
    scopes: ['companies:read', 'companies:write']
  },
  {
    id: 'deals',
    label: 'Deals',
    hint: 'See deals and move them between stages.',
    scopes: ['deals:read', 'deals:write', 'update-deal-stage', 'pipeline:write']
  },
  {
    id: 'tasks-notes',
    label: 'Tasks and notes',
    hint: 'See and create tasks, add notes.',
    scopes: ['tasks:read', 'tasks:write', 'notes:write']
  },
  {
    id: 'messages',
    label: 'Messages',
    hint: 'Read contact message threads. Sending (off by default) lets a connection send texts and emails. Every send is still checked for consent, quiet hours and your pauses.',
    scopes: ['messages:read', 'messages:send']
  },
  {
    id: 'approvals',
    label: 'Approvals',
    hint: 'Lets a workflow ask a person to approve something and read the answer. A connection can never approve for them.',
    scopes: ['approvals:read', 'approvals:write']
  },
  {
    id: 'run-logs',
    label: 'Run logs',
    hint: 'Lets a workflow report what it did, so you can see it in one place, and lets a connection read the run log.',
    scopes: ['runs:read', 'runs:write']
  },
  {
    id: 'agents',
    label: 'Agents',
    hint: 'See agent runs and start an approved agent. An agent never sends anything; a person approves every money step and first message.',
    scopes: ['agents:read', 'agents:run']
  },
  {
    id: 'tools',
    label: 'Connected tools',
    hint: 'See your connected apps and turn read tools on or off. Write tools stay with the owner in the portal; send tools can never be turned on.',
    scopes: ['tools:read', 'tools:write']
  },
  {
    id: 'calls',
    label: 'Calls',
    hint: 'See call history and log call results.',
    scopes: ['calls:read', 'calls:write', 'calls:recording', 'call-log:write']
  },
  {
    id: 'appointments',
    label: 'Appointments',
    hint: 'See and book appointments.',
    scopes: ['appointments:read', 'appointments:write']
  },
  {
    id: 'reporting',
    label: 'Reports and settings (read only)',
    hint: 'See client details, numbers and send state.',
    scopes: ['tenant:read', 'metrics:read', 'send-state:read']
  },
  {
    id: 'reputation',
    label: 'Reputation and presence',
    hint: 'See review numbers. Edit presence items: only the owner key can, client keys get 403.',
    scopes: ['reputation:read', 'reputation:write']
  },
  {
    id: 'referrals',
    label: 'Referrals',
    hint: 'See and add client referrals, and update their status. Reward amounts stay with the owner.',
    scopes: ['referrals:write']
  },
  {
    id: 'referral_requests',
    label: 'Referral requests',
    hint: 'See referral requests and ask chosen happy past clients, through the outbound gate. Sends stay off until the owner turns them on.',
    scopes: ['referral_requests:write']
  },
  {
    id: 'documents',
    label: 'Documents',
    hint: 'See client documents and get signed links. Upload and remove documents (PDF, up to 10 MB).',
    scopes: ['documents:read', 'documents:write']
  },
  {
    id: 'forms',
    label: 'Form submissions',
    hint: 'See what visitors sent through your forms. Replay a submission that failed to become a lead. Get short links to files visitors attached.',
    scopes: ['forms:read', 'forms:write', 'files:read']
  },
  {
    id: 'email-broadcasts',
    label: 'Email broadcasts (read only)',
    hint: 'See your email broadcasts and their numbers. Creating or sending one stays in the portal.',
    scopes: ['email:broadcasts:read']
  },
  {
    id: 'email-templates',
    label: 'Email templates (read only)',
    hint: 'See your saved email templates by name and subject. Changing one stays in the portal.',
    scopes: ['email:templates:read']
  },
  {
    id: 'notifications',
    label: 'Notifications',
    hint: 'See the owner notifications and mark them read.',
    scopes: ['notifications:read']
  },
  {
    id: 'reports',
    label: 'Reports and usage',
    hint: 'Read monthly reports and client usage, and generate a report for a month.',
    scopes: ['reports:read', 'reports:write', 'usage:read']
  },
  {
    id: 'settings',
    label: 'Business settings',
    hint: 'See and change business hours, the business profile and tags. Read the team list.',
    scopes: ['settings:read', 'settings:write']
  },
  {
    id: 'support',
    label: 'Support requests',
    hint: 'See your support requests and replies. Open a request or reply to one.',
    scopes: ['support:read', 'support:write']
  },
  {
    id: 'alex',
    label: 'Alex',
    hint: 'Pause Alex and change its call hours. Other Alex settings stay with Kynetic.',
    scopes: ['alex:write']
  },
  {
    id: 'automations',
    label: 'Automations',
    hint: 'Turn automation templates on or off.',
    scopes: ['automation:write']
  },
  {
    id: 'automation',
    label: 'Automation plumbing',
    hint: 'Acknowledge events from the portal.',
    scopes: ['event-ack']
  }
];

const READ_ONLY = SERVICE_TOKEN_SCOPES.filter(
  (s) => s.endsWith(':read') || s === 'contact-policy:read' || s === 'send-state:read'
);

export const SCOPE_PRESETS: {
  id: string;
  label: string;
  scopes: ServiceTokenScope[];
}[] = [
  { id: 'read-only', label: 'Read only', scopes: [...READ_ONLY] },
  {
    id: 'sales-agent',
    label: 'Sales agent',
    scopes: [
      ...READ_ONLY,
      'create-contact',
      'contacts:write',
      'update-deal-stage',
      'deals:write',
      'tasks:write',
      'notes:write',
      'calls:write',
      'call-log:write',
      'appointments:write',
      'contact-decisions:write'
    ]
  },
  // `messages:send` and `agents:run` are never part of a preset: the owner ticks them per connection
  // (SPEC-4-S1-01; an agent run spends the client's AI allowance).
  {
    id: 'everything',
    label: 'Everything',
    scopes: SERVICE_TOKEN_SCOPES.filter((s) => s !== 'messages:send' && s !== 'agents:run')
  }
];
