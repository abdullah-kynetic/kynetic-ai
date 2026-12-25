import { z } from 'zod';
import { buildEstimate, type Estimate } from './estimate';
import { PROBLEMS, ESTIMATE_DISCLAIMER, type ModuleKind } from './constants';
import type { CustomValues } from './custom-values';
import type { ProblemCard } from './problem-card';
import { buildLoomChecklist, buildLoomScript } from './loom';

// What one finished demo holds. The share page renders only from this and the custom values, so a demo
// can never show data from any other business or from the portal.

/** A sample dollar amount. It is never a bare number: the page prints the label next to it. */
const sampleMoney = z.object({ amount: z.number().nonnegative(), label: z.literal('Sample') });
export type SampleMoney = z.infer<typeof sampleMoney>;
const sm = (amount: number): SampleMoney => ({ amount, label: 'Sample' });

const step = z.object({
  label: z.string(),
  channel: z.string(),
  text: z.string(),
  notSent: z.boolean()
});

export const moduleSchema = z.discriminatedUnion('layout', [
  z.object({
    layout: z.literal('conversation'),
    lead: z.object({ who: z.string(), when: z.string(), text: z.string() }),
    steps: z
      .array(
        z.object({ at: z.string(), title: z.string(), text: z.string(), notSent: z.boolean() })
      )
      .min(2),
    timer: z.object({ label: z.string(), seconds: z.number().nonnegative() })
  }),
  z.object({ layout: z.literal('timeline'), subject: z.string(), steps: z.array(step).min(2) }),
  z.object({
    layout: z.literal('reactivation'),
    customers: z
      .array(z.object({ name: z.string(), lastJob: z.string(), year: z.number() }))
      .min(1),
    message: z.string(),
    recovered: z.object({ jobs: z.number(), amount: sampleMoney }),
    launchDisabled: z.literal(true)
  }),
  z.object({
    layout: z.literal('estimate_request'),
    projectTypes: z
      .array(z.object({ label: z.string(), low: sampleMoney, high: sampleMoney }))
      .min(1),
    captured: z.object({ summary: z.string() })
  }),
  z.object({
    layout: z.literal('room_preview'),
    rooms: z
      .array(z.object({ key: z.string(), label: z.string(), options: z.array(z.string()) }))
      .min(1),
    currentSite: z.object({
      screenshot: z.string().nullable(),
      placeholder: z.boolean(),
      url: z.string()
    }),
    projectPhotos: z.array(z.string())
  }),
  z.object({
    layout: z.literal('reviews'),
    reviews: z
      .array(
        z.object({
          stars: z.number().min(1).max(5),
          text: z.string(),
          placeholder: z.boolean(),
          draft: z.string()
        })
      )
      .min(1)
  }),
  z.object({
    layout: z.literal('ads'),
    competitorAds: z.array(
      z.object({ headline: z.string(), text: z.string(), libraryUrl: z.string() })
    ),
    customAds: z.array(z.object({ headline: z.string(), text: z.string() })).length(3)
  }),
  z.object({
    layout: z.literal('compare'),
    before: z.array(z.string()),
    after: z.array(z.string()),
    placeholder: z.boolean()
  }),
  z.object({
    layout: z.literal('team'),
    roles: z
      .array(z.object({ title: z.string(), handles: z.string(), ownerDecides: z.string() }))
      .min(2)
  })
]);
export type DemoModule = z.infer<typeof moduleSchema>;

export const demoOutputsSchema = z.object({
  version: z.literal(1),
  generatedBy: z.enum(['deterministic', 'claude']),
  moduleKind: z.string(),
  moduleTitle: z.string(),
  mainProblem: z.string(),
  proof: z.object({
    statement: z.string(),
    items: z.array(z.object({ text: z.string(), url: z.string(), date: z.string() })),
    facts: z.array(z.string()),
    existingToolNote: z.string().nullable()
  }),
  module: moduleSchema,
  estimate: z.custom<Estimate>(
    (v) => typeof v === 'object' && v !== null && 'disclaimer' in v && 'label' in v
  ),
  loomScript: z.string(),
  loomChecklist: z.array(z.string()),
  placeholders: z.array(z.string()),
  /** The second problem is named here for the Loom script only. It is never rendered as a module. */
  secondProblemLine: z.string().nullable()
});
export type DemoOutputs = z.infer<typeof demoOutputsSchema>;

/** Internal wording in scan evidence ("; also: ...", run notes) never goes on the prospect's page. */
function plainEvidence(text: string): string {
  return text.split(/;\s*also:/i)[0].trim();
}
function sourceLabel(url: string, note?: string): string {
  if (/pagespeed\.web\.dev/i.test(url)) return 'Google PageSpeed Insights';
  if (/google\.com\/maps/i.test(url)) return 'Google Maps listing';
  return note && !/dry run|map section/i.test(note) ? note : 'Public page';
}

function proofFor(card: ProblemCard, v: CustomValues): DemoOutputs['proof'] {
  const f = card.facts as {
    reviewCount?: number | null;
    rating?: number | null;
    pagespeedMobile?: number | null;
    lcpSeconds?: number | null;
    competitors?: { name: string; review_count: number | null }[];
  };
  const facts: string[] = [];
  if (f.pagespeedMobile != null)
    facts.push(
      `Mobile PageSpeed score: ${f.pagespeedMobile} out of 100${f.lcpSeconds != null ? ` (largest content loads in ${f.lcpSeconds} seconds)` : ''}`
    );
  if (f.reviewCount != null)
    facts.push(`${f.reviewCount} Google reviews${f.rating != null ? `, rated ${f.rating}` : ''}`);
  // Competitors stay anonymous on a page the prospect sees.
  for (const c of (f.competitors ?? []).slice(0, 3))
    if (c.review_count != null) facts.push(`A nearby competitor: ${c.review_count} reviews`);
  const items = card.mainEvidenceItems.map((e) => ({
    text: sourceLabel(e.url, e.note),
    url: e.url,
    date: e.date ?? v.meta.data_checked_on
  }));
  if (items.length === 0)
    for (const url of card.evidenceLinks.slice(0, 3))
      items.push({ text: sourceLabel(url), url, date: v.meta.data_checked_on });
  const statement =
    card.mainProblem === 'P8' && f.pagespeedMobile != null
      ? `On Google's mobile speed test, your website scores ${f.pagespeedMobile} out of 100.`
      : plainEvidence(card.mainEvidence) ||
        'PLACEHOLDER: the public evidence for this problem is not recorded yet.';
  return { statement, items, facts, existingToolNote: card.existingToolNote };
}

function service(v: CustomValues): string {
  return (v.business.specialties[0] ?? 'remodeling project').toLowerCase();
}
const sign = (v: CustomValues) =>
  v.business.owner_first_name
    ? `${v.business.owner_first_name} at ${v.business.name}`
    : v.business.name;

function buildModule(
  kind: ModuleKind,
  card: ProblemCard,
  v: CustomValues,
  currentShot: string | null
): { module: DemoModule; placeholders: string[] } {
  const name = v.business.name;
  const svc = service(v);
  const placeholders: string[] = [];
  switch (kind) {
    case 'speed_to_lead':
      return {
        placeholders,
        module: {
          layout: 'conversation',
          lead: {
            who: 'Sample homeowner',
            when: 'Saturday, 9:42 pm',
            text: `Hi, I'd like a free estimate for a ${svc}. Can someone call me?`
          },
          steps: [
            {
              at: '0:08',
              title: 'Instant reply',
              text: `Thanks for reaching out to ${name}. We got your request for a ${svc} and a team member will call you first thing in the morning. What is the best time? Reply here any time. — ${sign(v)}`,
              notSent: true
            },
            {
              at: '0:09',
              title: 'Call task created',
              text: `Call the sample homeowner about a ${svc}. Reply already sent.`,
              notSent: true
            },
            {
              at: '8:00 am',
              title: 'Owner sees it first',
              text: 'The request is at the top of the morning list, with the conversation attached.',
              notSent: true
            }
          ],
          timer: { label: 'First reply', seconds: 8 }
        }
      };
    case 'missed_call':
      return {
        placeholders,
        module: {
          layout: 'conversation',
          lead: {
            who: 'Sample caller',
            when: 'Tuesday, 6:15 pm (after hours)',
            text: 'Missed call, no voicemail.'
          },
          steps: [
            {
              at: '0:05',
              title: 'Text back',
              text: `Hi, this is ${name}. Sorry we missed your call. What are you looking to get done? We can set up a free estimate. — ${sign(v)}`,
              notSent: true
            },
            {
              at: '0:40',
              title: 'Caller replies',
              text: `Looking at a ${svc}, can someone come this week?`,
              notSent: true
            },
            {
              at: '1:10',
              title: 'Estimate offered',
              text: 'Two open estimate times are offered. The caller picks one.',
              notSent: true
            }
          ],
          timer: { label: 'Text back', seconds: 5 }
        }
      };
    case 'estimate_followup': {
      const days: [string, string][] = [
        [
          'Day 2',
          `Hi, this is ${sign(v)}. I wanted to make sure the estimate for your ${svc} arrived. Happy to answer any questions.`
        ],
        [
          'Day 5',
          `Following up on your ${svc} estimate. Would a quick call help? I can walk through the line items.`
        ],
        [
          'Day 10',
          `Checking in. If timing is the question, we can talk about a schedule that works for you.`
        ],
        [
          'Day 20',
          `Your estimate for the ${svc} is still open. Want us to hold a spot on the calendar?`
        ],
        [
          'Day 30',
          `Last note from us on this estimate. If your plans changed, no problem. If you would like to go ahead, just reply.`
        ]
      ];
      return {
        placeholders,
        module: {
          layout: 'timeline',
          subject: `Sample estimate: ${svc} (sample customer)`,
          steps: days.map(([label, text]) => ({ label, channel: 'Text', text, notSent: true }))
        }
      };
    }
    case 'estimate_reminders':
      return {
        placeholders,
        module: {
          layout: 'timeline',
          subject: `Sample estimate visit: ${svc} (sample customer)`,
          steps: [
            {
              label: 'On booking',
              channel: 'Text',
              text: `You're booked with ${name} for a free estimate. Reply to confirm or to move the time.`,
              notSent: true
            },
            {
              label: 'Day before',
              channel: 'Text',
              text: `Reminder: ${name} will visit tomorrow for your estimate. Reply C to confirm.`,
              notSent: true
            },
            {
              label: 'Morning of',
              channel: 'Text',
              text: `Today's the day. ${sign(v)} will arrive in your window. Reply if anything changed.`,
              notSent: true
            }
          ]
        }
      };
    case 'referral_requests':
      return {
        placeholders,
        module: {
          layout: 'timeline',
          subject: `Sample finished job: ${svc} (sample customer)`,
          steps: [
            {
              label: 'Job marked finished',
              channel: 'Portal',
              text: 'The job moves to Finished. The sample customer is happy and left a good rating.',
              notSent: false
            },
            {
              label: 'Day 7',
              channel: 'Text',
              text: `Thanks again for choosing ${name}. If a friend or neighbor is planning a project, we would love to help. Just reply with their name. — ${sign(v)}`,
              notSent: true
            }
          ]
        }
      };
    case 'review_requests':
      return {
        placeholders: v.business.review_count == null ? ['Review link: PLACEHOLDER'] : [],
        module: {
          layout: 'timeline',
          subject: `Sample finished jobs (every customer gets the request)`,
          steps: [
            {
              label: 'Job finished',
              channel: 'Portal',
              text: 'The job moves to Finished.',
              notSent: false
            },
            {
              label: 'Next day',
              channel: 'Text',
              text: `Thanks for choosing ${name}. Would you share how it went? It takes a minute: [your Google review link]. — ${sign(v)}`,
              notSent: true
            },
            {
              label: 'Day 4 if no reply',
              channel: 'Text',
              text: `Quick reminder, if you have a minute to share how your ${svc} went, it helps us a lot.`,
              notSent: true
            }
          ]
        }
      };
    case 'reactivation':
      return {
        placeholders,
        module: {
          layout: 'reactivation',
          customers: [
            ['Sample customer 1', 'Kitchen remodel', 2021],
            ['Sample customer 2', 'Bathroom remodel', 2022],
            ['Sample customer 3', 'Deck', 2020],
            ['Sample customer 4', 'Basement finish', 2023],
            ['Sample customer 5', 'Kitchen remodel', 2019],
            ['Sample customer 6', 'Bathroom remodel', 2021],
            ['Sample customer 7', 'Flooring', 2022],
            ['Sample customer 8', 'Painting', 2023]
          ].map(([n, j, y]) => ({ name: n as string, lastJob: j as string, year: y as number })),
          message: `Hi, it's ${sign(v)}. It has been a while since we finished your project. How is everything holding up? If you are thinking about the next one, we would love to help.`,
          recovered: { jobs: 2, amount: sm(30000) },
          launchDisabled: true
        }
      };
    case 'estimate_request':
      return {
        placeholders,
        module: {
          layout: 'estimate_request',
          projectTypes: [
            { label: 'Kitchen remodel', low: sm(18000), high: sm(35000) },
            { label: 'Bathroom remodel', low: sm(9000), high: sm(20000) },
            { label: 'Whole-home update', low: sm(40000), high: sm(90000) }
          ],
          captured: {
            summary: `Sample homeowner chose Kitchen remodel and asked for a free estimate from ${name}.`
          }
        }
      };
    case 'room_preview':
      if (!currentShot) placeholders.push('Current site screenshot: PLACEHOLDER');
      placeholders.push(
        'Room images: Sample image (add the business project photos to replace them)'
      );
      return {
        placeholders,
        module: {
          layout: 'room_preview',
          rooms: [
            {
              key: 'kitchen',
              label: 'Kitchen',
              options: ['White shaker cabinets', 'Quartz counters', 'Dark island', 'Warm oak floor']
            },
            {
              key: 'bathroom',
              label: 'Bathroom',
              options: [
                'Walk-in shower',
                'Tile surround',
                'Floating vanity',
                'Matte black fixtures'
              ]
            }
          ],
          currentSite: {
            screenshot: currentShot,
            placeholder: !currentShot,
            url: v.business.website
          },
          projectPhotos: v.business.project_photos
        }
      };
    case 'review_replies':
      return {
        placeholders: ['Review text: PLACEHOLDER (no review text was supplied)'],
        module: {
          layout: 'reviews',
          reviews: [
            {
              stars: 5,
              text: 'PLACEHOLDER: a recent five-star review goes here.',
              placeholder: true,
              draft: `Thank you so much. It was a pleasure working on your ${svc}. — ${sign(v)}`
            },
            {
              stars: 2,
              text: 'PLACEHOLDER: a recent low review goes here.',
              placeholder: true,
              draft: `Thank you for telling us. We are sorry this fell short. Please call us so we can make it right. — ${sign(v)}`
            }
          ]
        }
      };
    case 'ad_teardown':
      return {
        placeholders: v.competitor.ads.length
          ? []
          : ['Competitor ads: PLACEHOLDER (no ads data in the scan)'],
        module: {
          layout: 'ads',
          competitorAds: v.competitor.ads.map((a) => ({
            headline: a.headline,
            text: a.primary_text,
            libraryUrl: a.library_url
          })),
          customAds: [
            {
              headline: `${name}: free estimate`,
              text: `Planning a ${svc}? Get a free estimate from ${name}.`
            },
            {
              headline: `See what a ${svc} could look like`,
              text: `Preview your room, then book a visit with ${name}.`
            },
            {
              headline: `Local ${svc} team`,
              text: `${name} serves ${v.business.metro || 'your area'}. Ask for your free estimate.`
            }
          ]
        }
      };
    case 'profile_mock':
      return {
        placeholders: ['Profile facts: PLACEHOLDER where not in the scan'],
        module: {
          layout: 'compare',
          before: ['Few recent photos', 'No recent posts', 'Services list incomplete'],
          after: [
            'Project photos added each month',
            'A post each week',
            'Every service listed with a short description',
            'Questions answered'
          ],
          placeholder: true
        }
      };
    case 'managed_team':
      return {
        placeholders,
        module: {
          layout: 'team',
          roles: [
            {
              title: 'Front desk',
              handles: 'Answers new requests and missed calls right away.',
              ownerDecides: 'Which estimates to book and which to decline.'
            },
            {
              title: 'Follow-up',
              handles: 'Keeps every estimate moving after it is sent.',
              ownerDecides: 'Any change in price or scope.'
            },
            {
              title: 'Reviews and referrals',
              handles: 'Asks every finished customer for a review and a referral.',
              ownerDecides: 'How to answer a difficult review.'
            },
            {
              title: 'Morning summary',
              handles: 'Puts the day on one page for the owner.',
              ownerDecides: 'What gets done first.'
            }
          ]
        }
      };
  }
}

/** The deterministic build: every demo can be built without claude -p. */
export function buildDemoOutputs(input: {
  card: ProblemCard;
  values: CustomValues;
  slug: string;
  currentSiteScreenshot?: string | null;
  generatedBy?: 'deterministic' | 'claude';
}): DemoOutputs {
  const { card, values } = input;
  const info = PROBLEMS[card.mainProblem];
  const built = buildModule(info.module, card, values, input.currentSiteScreenshot ?? null);
  const estimate = buildEstimate(card.mainProblem, values.audit);
  const second = card.secondProblem ? PROBLEMS[card.secondProblem] : null;
  const secondProblemLine = second
    ? `One more thing I noticed: ${second.name.toLowerCase()}. We can look at that after this.`
    : null;
  const outputs: DemoOutputs = {
    version: 1,
    generatedBy: input.generatedBy ?? 'deterministic',
    moduleKind: info.module,
    moduleTitle: info.moduleTitle,
    mainProblem: card.mainProblem,
    proof: proofFor(card, values),
    module: built.module,
    estimate,
    loomScript: '',
    loomChecklist: [],
    placeholders: [
      ...built.placeholders,
      ...(values.meta.placeholder ? ['Demo data is PLACEHOLDER (live data was not reachable)'] : [])
    ],
    secondProblemLine
  };
  outputs.loomScript = buildLoomScript({ card, values, outputs });
  outputs.loomChecklist = buildLoomChecklist(values);
  return demoOutputsSchema.parse(outputs);
}

const NAMED_ASSISTANTS = /\b(alex|maya|nora|emily|siri|jarvis|cortana)\b/i;

/** Guardrail checks on any outputs, including ones written by claude -p. Returns problems found. */
export function checkOutputs(o: DemoOutputs, ownerFirstName = ''): string[] {
  const problems: string[] = [];
  const text = JSON.stringify(o);
  const owner = ownerFirstName.trim().toLowerCase();
  const named = text.match(new RegExp(NAMED_ASSISTANTS, 'gi')) ?? [];
  if (named.some((n) => n.toLowerCase() !== owner))
    problems.push('A named assistant or persona appears.');
  if (o.estimate.disclaimer !== ESTIMATE_DISCLAIMER)
    problems.push('The estimate disclaimer line is not exact.');
  if (o.estimate.status === 'estimated' && o.estimate.label !== 'Estimate')
    problems.push('The estimate is not labeled.');
  if (o.estimate.status === 'not_confirmed' && o.estimate.headline)
    problems.push('An unconfirmed estimate has a figure.');
  // Bare dollar figures are allowed only in the estimate object and the Loom script lines that say "estimate".
  const withoutAllowed = JSON.stringify({
    ...o,
    estimate: null,
    loomScript: '',
    loomChecklist: []
  });
  if (/\$\s?\d/.test(withoutAllowed))
    problems.push('A dollar figure appears outside the labeled estimate and sample amounts.');
  for (const line of o.loomScript.split('\n'))
    if (/\$\s?\d/.test(line) && !/estimate/i.test(line))
      problems.push(`Loom line has an unlabeled dollar figure: ${line.slice(0, 60)}`);
  if (
    /\b(guarantee[ds]?|guaranteed results)\b/i.test(o.loomScript.replace(/Not a guarantee/gi, ''))
  )
    problems.push('The script promises a result.');
  return problems;
}
