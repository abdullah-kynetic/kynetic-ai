import {
  PROBLEMS,
  SYSTEM_NAMES,
  BRAND_LINE,
  CTA_LABEL,
  DEMO_BANNER,
  ESTIMATE_DISCLAIMER,
  type ProblemId
} from './constants';
import type { CustomValues } from './custom-values';
import type { ProblemCard } from './problem-card';

// The build brief: exactly what to build for the ONE main problem, in markdown. The second problem is
// only a sentence in the Loom script, never a module.

type Spec = { build: string[]; seed: string[]; estimateMethod: string; beats: string[] };

const SPECS: Record<ProblemId, Spec> = {
  P1: {
    build: [
      'Speed to Lead screen: a simulated form lead arrives, an instant reply is drafted in the business voice, a call task is created, and a response timer is shown.',
      'Every message carries a "Not sent" badge.'
    ],
    seed: [
      'One simulated homeowner form request for the most common service.',
      'Reply text of two lines, signed with the business name.'
    ],
    estimateMethod:
      'Leads a month x share never answered (23%, HBR 2011) x close rate x average job. Needs the leads-a-month number from the audit; otherwise "not confirmed".',
    beats: [
      'Show the request arriving.',
      'Show the instant reply and the timer.',
      'Show the call task created for the owner.'
    ]
  },
  P2: {
    build: [
      'Speed to Lead screen with missed-call text-back: a simulated missed call, the instant text back, and the booked estimate.',
      'Every message carries a "Not sent" badge.'
    ],
    seed: [
      'One simulated missed call after hours.',
      'A text-back of two lines, signed with the business name.'
    ],
    estimateMethod:
      'Calls a month x share missed (38%, Clockwork 2026) x close rate x average job. Needs calls-a-month from the audit; otherwise "not confirmed".',
    beats: ['Show the missed call.', 'Show the text back.', 'Show the estimate booked.']
  },
  P3: {
    build: [
      'Estimate Follow-Up timeline: day 2, 5, 10, 20 and 30 steps for one sample estimate, each with a "Not sent" badge.'
    ],
    seed: [
      'One sample estimate for the most common service.',
      'Five follow-up messages, one per step, in the business voice.'
    ],
    estimateMethod:
      'Quotes a month x close-rate lift from follow-up (10 to 20 points, weak benchmark) x average job. Needs quotes-a-month from the audit; otherwise "not confirmed".',
    beats: ['Walk the estimate from sent to day 30.', 'Point out that nothing goes quiet.']
  },
  P4: {
    build: [
      'Past Customer Reactivation preview: a sample past-customer list, the check-in message, and a recovered-revenue view with sample amounts labeled Sample.',
      'The Launch button is disabled.'
    ],
    seed: [
      'Eight sample past customers with a sample last job and year.',
      'One friendly check-in message.'
    ],
    estimateMethod:
      'Past customers x 1.3% who book (single vendor case, weak to medium) x average job. Needs the list size from the audit; otherwise "not confirmed".',
    beats: [
      'Show the old customers list.',
      'Show the check-in message.',
      'Show the recovered-revenue view.'
    ]
  },
  P5: {
    build: [
      'Review Requests flow: a finished job triggers a request that goes to every customer (no review gating), with the business review link.'
    ],
    seed: [
      'Three sample finished jobs.',
      'One review request text with the real review link when found, else a PLACEHOLDER link.'
    ],
    estimateMethod:
      'No dollar figure. Show the review count and rating against nearby competitors, from the scan.',
    beats: [
      'Show a job marked finished.',
      'Show the request going out to every customer.',
      'Show the review count against competitors.'
    ]
  },
  P6: {
    build: [
      'Review reply drafts: recent reviews with a drafted owner reply for each, including low ones.'
    ],
    seed: [
      'Reviews come from the scan only. Without review text, show clearly marked PLACEHOLDER review cards.'
    ],
    estimateMethod: 'No dollar figure.',
    beats: ['Show the unanswered reviews.', 'Show the drafted replies.']
  },
  P7: {
    build: [
      'Estimate Request Page in the business brand: pick a project type and size, see a sample range, and the request is captured (demo only, nothing is sent).'
    ],
    seed: [
      'Three project types from the business services.',
      'A sample range per type, labeled as an estimate.'
    ],
    estimateMethod:
      'No dollar figure from the problem itself. The page shows sample ranges labeled Sample.',
    beats: [
      'Show the page on a phone.',
      'Pick a project and see the range.',
      'Show the captured request.'
    ]
  },
  P8: {
    build: [
      'Room Remodel Preview Site side by side with the current site: pick a room and options, see a clearly different after image.',
      'Use the business own project photos when supplied, else photo-style placeholders labeled "Sample image".'
    ],
    seed: [
      'Two rooms (kitchen, bathroom) with a before and an after.',
      'A screenshot of the current site, or a PLACEHOLDER box.'
    ],
    estimateMethod: 'No dollar figure. The PageSpeed result is the proof.',
    beats: ['Show the current site.', 'Show the new site.', 'Pick a room and see the preview.']
  },
  P9: {
    build: [
      'Competitor Ad Teardown + 3 custom ads in the business brand. Only built when ads data is in the scan output.'
    ],
    seed: [
      'The competitor ads from the scan.',
      'Three custom ads using only facts about the business.'
    ],
    estimateMethod: 'No dollar claim before the ad budget is known.',
    beats: ['Show how long the competitor ads have run.', 'Show the three custom ads.']
  },
  P10: {
    build: [
      'Profile mock (add-on): the current Google profile next to an improved mock with posts, photos, services and Q&A.'
    ],
    seed: ['Profile facts from the scan; the rest marked PLACEHOLDER.'],
    estimateMethod: 'No dollar figure.',
    beats: ['Show the current profile.', 'Show the improved mock.']
  },
  P11: {
    build: [
      'Referral Requests flow: after a happy job, a referral ask goes out, with a "Not sent" badge.'
    ],
    seed: ['Three sample finished jobs and one referral message.'],
    estimateMethod: 'No dollar figure.',
    beats: ['Show a happy job.', 'Show the referral ask.']
  },
  P12: {
    build: [
      'Estimate reminders: confirmation, day-before and morning-of messages for one sample visit, with a "Not sent" badge.'
    ],
    seed: ['One sample estimate visit and three reminder messages.'],
    estimateMethod:
      'Missed estimate visits a month x close rate x average job. Needs the missed-visit count from the audit; otherwise "not confirmed".',
    beats: ['Show the booked visit.', 'Show the three reminders.']
  },
  P13: {
    build: [
      'Local search snapshot (add-on): who shows up for the main search, where the business is, and what would help.'
    ],
    seed: ['Search results from the scan; anything missing marked PLACEHOLDER.'],
    estimateMethod: 'No dollar figure.',
    beats: ['Show who ranks.', 'Show what would help.']
  },
  P14: {
    build: [
      'Managed AI Team overview in the business brand: what the team handles (calls, follow-up, reviews) and what the owner still decides.'
    ],
    seed: ['Four team roles with a plain description each. No assistant names.'],
    estimateMethod: 'No dollar figure.',
    beats: ['Show the team overview.', 'Show what the owner still decides.']
  }
};

export function buildBrief(input: {
  card: ProblemCard;
  values: CustomValues;
  slug: string;
}): string {
  const { card, values, slug } = input;
  const p = card.mainProblem;
  const info = PROBLEMS[p];
  const spec = SPECS[p];
  const second = card.secondProblem ? PROBLEMS[card.secondProblem] : null;
  const b = values.business;
  const lines: string[] = [
    `# Build brief: ${b.name} (${slug})`,
    '',
    `Brand line: ${BRAND_LINE}. Call to action: "${CTA_LABEL}". Banner: "${DEMO_BANNER}".`,
    'No named AI assistant or persona anywhere. No sends, calls or messages to anyone.',
    '',
    '## Main problem (the only module)',
    `- ${p}: ${info.name} (${info.moduleTitle})`,
    `- System: ${SYSTEM_NAMES[info.system]}`,
    `- Module: ${info.module}`,
    `- Evidence (${card.mainStrength}): ${card.mainEvidence || 'none recorded'}`,
    ...card.evidenceLinks.slice(0, 5).map((l) => `- Source: ${l}`),
    ...(card.existingToolNote ? [`- Note: ${card.existingToolNote}`] : []),
    '',
    '## Second problem',
    second
      ? `- ${second.id}: ${second.name}. One sentence in the Loom script only. Do NOT build a module for it.`
      : '- None recorded.',
    '',
    '## Brand (custom values)',
    `- Name: ${b.name}`,
    `- Colors: primary ${b.colors.primary}, accent ${b.colors.accent}`,
    `- Logo: ${b.logo_data_uri || b.logo_url ? 'found' : 'none found, use a text logo'}`,
    `- Phone: ${b.phone_display || 'not found'}`,
    `- City and metro: ${b.city || '-'}, ${b.metro}`,
    `- Owner first name: ${b.owner_first_name || 'not given'}`,
    '',
    '## What to build',
    ...spec.build.map((x) => `- ${x}`),
    '',
    '## Sample data to seed',
    ...spec.seed.map((x) => `- ${x}`),
    '- Every sample amount is labeled "Sample". Every estimate is labeled "Estimate".',
    '',
    '## Estimate method',
    `- ${spec.estimateMethod}`,
    `- Exact line on screen: "${ESTIMATE_DISCLAIMER}"`,
    '- If an input has no public source, use the labeled benchmark range and mark the assumption. With no sourced basis, show "Dollar estimate: not confirmed".',
    '',
    '## Loom beats (60 to 90 seconds, face on camera)',
    '- Proof beat: the public evidence with its source.',
    '- Building-it beat: show the demo being built or the build shot.',
    ...spec.beats.map((x) => `- ${x}`),
    '- Current vs new, where the problem is the website.',
    ...(second ? [`- One sentence on ${second.name.toLowerCase()}.`] : []),
    '- Estimate beat only if the estimate is sourced.',
    '- Soft close with the button.',
    '',
    '## Acceptance checks',
    '- Brand: name, logo and colors match the business.',
    '- Mobile: layout works at 390 px wide.',
    '- Only the main problem module appears.',
    '- Every dollar figure is labeled Sample or Estimate.',
    `- Banner "${DEMO_BANNER}" is present.`,
    '- Nothing can send, call or message.',
    '- No assistant name appears.'
  ];
  return lines.join('\n');
}

export const briefSpecs = SPECS;
