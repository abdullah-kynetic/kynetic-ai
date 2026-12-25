import type { LeadSiteInput } from './config';

// The two example sites from rank-and-rent/sites/ (Laredo crane rental, Tyler septic). The real service and
// town pairs come from separate demand research, so these exist to prove the stack end to end. Every number
// below is a placeholder assumption, not market data: average job values and close rates are estimates the
// proof report labels as estimates. Phone numbers are reserved fake numbers (555-01xx).

const HONEST_GREETING =
  'Thanks for calling. I am an automated assistant for a referral service. I can take your details and pass them to a local provider.';

export const EXAMPLE_SITES: Record<string, LeadSiteInput> = {
  'laredo-crane-rental': {
    serviceSlug: 'crane-rental',
    serviceLabel: 'Crane Rental',
    town: 'Laredo',
    state: 'TX',
    timezone: 'America/Chicago',
    siteConfigPath: 'rank-and-rent/sites/laredo-crane-rental.json',
    tracking: { status: 'placeholder', numberE164: '+19565550100' },
    renter: null,
    avgJobValueCents: 180_000,
    assumedCloseRatePct: 20,
    allowedOrigins: ['https://laredo-crane-rental.example'],
    receptionist: {
      stack: 'pipecat',
      enabled: false,
      greeting: HONEST_GREETING,
      qualifyingQuestions: [
        {
          key: 'load',
          question: 'What do you need lifted, and about how much does it weigh?',
          required: true
        },
        {
          key: 'where',
          question: 'Where is the lift, and where does the load need to go?',
          required: true
        },
        { key: 'height', question: 'About how high does it need to go?', required: false },
        { key: 'dates', question: 'What day or days do you need the crane?', required: true }
      ],
      transferToRenter: { enabled: false, numberE164: null, urgentKeywords: [] },
      afterHours: {
        answerMode: 'always',
        closedMessage:
          'No one is available to talk right now. I will pass your request to a local provider, who will call you back.'
      }
    }
  },
  'tyler-septic-service': {
    serviceSlug: 'septic-service',
    serviceLabel: 'Septic Service',
    town: 'Tyler',
    state: 'TX',
    timezone: 'America/Chicago',
    siteConfigPath: 'rank-and-rent/sites/tyler-septic-service.json',
    tracking: { status: 'placeholder', numberE164: '+19035550100' },
    renter: null,
    avgJobValueCents: 45_000,
    assumedCloseRatePct: 30,
    allowedOrigins: ['https://tyler-septic-service.example'],
    receptionist: {
      stack: 'elevenlabs',
      enabled: false,
      greeting: HONEST_GREETING,
      qualifyingQuestions: [
        {
          key: 'issue',
          question:
            'What is going on with your septic system: pumping, a backup, or something else?',
          required: true
        },
        {
          key: 'tank',
          question: 'Do you know the size of the tank, or when it was last pumped?',
          required: false
        },
        { key: 'address', question: 'What is the address or the nearest town?', required: true },
        {
          key: 'urgent',
          question: 'Is sewage backing up into the house right now?',
          required: true
        }
      ],
      transferToRenter: {
        enabled: false,
        numberE164: null,
        urgentKeywords: ['backing up', 'overflow', 'flooding']
      },
      afterHours: {
        answerMode: 'always',
        closedMessage:
          'No one is available to talk right now. I will pass your request to a local provider, who will call you back.'
      }
    }
  }
};
