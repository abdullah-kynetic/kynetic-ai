import type { Brand } from '../../src/lib/public-surface/html';
import { DEFAULT_BRAND } from '../../src/lib/public-surface/html';
import { formDefinitionSchema } from '../../src/server/forms/definition';
import type { PublicForm } from '../../src/server/forms/public';
import type { Block } from '../../src/server/pages/blocks';
import { renderForm } from '../../src/server/public-render/form';
import { renderLandingPage } from '../../src/server/public-render/page';
import {
  renderSurvey,
  renderSurveyNeutral,
  renderSurveyThanks
} from '../../src/server/public-render/survey';
import { AFTER_JOB_SURVEY } from '../../src/server/surveys/definition';
import { shell } from '../../src/lib/public-surface/html';
import { calculatorConfigSchema, computeEstimate } from '../../src/server/quote-calculator/config';
import type { PublicCalculator } from '../../src/server/quote-calculator/public';
import {
  renderCalculatorInputs,
  renderCalculatorResult,
  renderCalculatorThanks
} from '../../src/server/public-render/quote-calculator';

// Seed content for the SPEC-5-07 checks: every public surface and state, rendered with the real code.

export const FORM_ID = '33333333-3333-4333-8333-333333333333';

export const publicForm: PublicForm = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  formId: FORM_ID,
  slug: 'quote',
  name: 'Request a quote',
  successMessage: 'Thanks. We will be in touch.',
  redirectUrl: null,
  allowedEmbedOrigins: [],
  versionId: '44444444-4444-4444-8444-444444444444',
  version: 1,
  definition: formDefinitionSchema.parse({
    fields: [
      {
        key: 'name',
        type: 'text',
        label: 'Your name',
        required: true,
        mapsTo: 'firstName'
      },
      {
        key: 'phone',
        type: 'phone',
        label: 'Phone',
        required: true,
        mapsTo: 'phone'
      },
      { key: 'email', type: 'email', label: 'Email', mapsTo: 'email' },
      {
        key: 'kind',
        type: 'select',
        label: 'Project',
        mapsTo: 'serviceType',
        options: [
          { value: 'roof', label: 'Roof' },
          { value: 'kitchen', label: 'Kitchen' }
        ]
      },
      {
        key: 'notes',
        type: 'textarea',
        label: 'Tell us more',
        helpText: 'Optional details'
      }
    ],
    consent: { blocks: [{ wordingKey: 'sms_marketing', channel: 'sms' }] }
  }),
  wordings: [
    {
      id: '55555555-5555-4555-8555-555555555555',
      key: 'sms_marketing',
      version: 1,
      channel: 'sms',
      text: 'I agree that Example Remodeling may text me about my project. Message frequency varies. Message and data rates may apply. Reply STOP to cancel and HELP for help. Consent is not a condition of purchase.',
      textSha256: 'a'.repeat(64)
    }
  ]
};

const footer: Block = {
  type: 'footer',
  businessName: 'Example Remodeling',
  phone: '+1 555 010 0199',
  address: '12 Main St, Springfield',
  licenseLine: 'Licence number on request',
  privacyUrl: '/privacy',
  termsUrl: '/terms'
};
const hero: Block = {
  type: 'hero',
  headline: 'Roofs and kitchens, done right',
  subhead: 'Family owned. Free written quotes.',
  ctaLabel: 'Get a free quote',
  ctaTarget: 'form'
};
const proof: Block = {
  type: 'proof',
  items: [
    { kind: 'stat', text: 'Serving Springfield since 2009' },
    {
      kind: 'review',
      text: 'They showed up on time and left the site clean.',
      source: 'Dana, Springfield',
      typedByClient: true
    }
  ]
};

export const TEMPLATES: Record<string, Block[]> = {
  'remodeler-lead': [hero, proof, { type: 'form', formId: FORM_ID }, footer],
  'remodeler-booking': [
    { ...hero, ctaTarget: 'booking' } as Block,
    { type: 'booking', label: 'Book a free visit' },
    proof,
    footer
  ],
  'simple-contact': [
    { ...hero, ctaTarget: 'phone' } as Block,
    {
      type: 'text',
      heading: 'How it works',
      body: 'Tell us what you need. We call you back the same day with a plan and a price.'
    },
    { type: 'form', formId: FORM_ID },
    footer
  ]
};

export function renderTemplate(key: string, brand?: string | null) {
  return renderLandingPage({
    tenantSlug: 'example',
    pageSlug: key,
    baseUrl: 'https://portal.example.test',
    seoTitle: 'Example Remodeling',
    seoDescription: 'Roofs and kitchens',
    noindex: true,
    brandColor: brand ?? null,
    blocks: TEMPLATES[key]!,
    assets: [],
    forms: new Map([[FORM_ID, publicForm]]),
    renderToken: () => '1700000000000.sig',
    bookingAvailable: true
  });
}

export const TOKEN = 'A'.repeat(43);
const survey = {
  invitationId: 'x',
  tenantId: 'y',
  businessName: 'Example Remodeling',
  questions: AFTER_JOB_SURVEY,
  thankYouText: 'Thank you. We read every answer.',
  reviewUrl: 'https://g.page/r/example/review'
};

function formPage(errors?: Record<string, string[]>) {
  return shell({
    title: publicForm.name,
    noindex: true,
    body:
      `<main><h1>${publicForm.name}</h1>` +
      renderForm(publicForm, {
        action: '/f/example/quote/submit',
        renderToken: '1700000000000.sig',
        pageUrl: 'https://portal.example.test/f/example/quote',
        state: errors ? { errors, values: { name: 'Dana' } } : undefined
      }) +
      `</main>`
  });
}

// SPEC-S4-A12: the quote calculator pages, rendered with the real code. Sample numbers are test-only.
const calcConfig = calculatorConfigSchema.parse({
  projectTypes: [
    {
      key: 'kitchen',
      label: 'Kitchen remodel',
      unit: 'sqft',
      unitLabel: 'sq ft',
      lowPerUnit: 100,
      highPerUnit: 200,
      minSize: 50,
      maxSize: 1000
    },
    {
      key: 'roof',
      label: 'Roof repair',
      unit: 'flat',
      lowPerUnit: 1500,
      highPerUnit: 4000
    }
  ],
  finishLevels: [
    { key: 'standard', label: 'Standard', multiplier: 1 },
    { key: 'premium', label: 'Premium', multiplier: 1.5 }
  ]
});
export const publicCalculator: PublicCalculator = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  tenantName: 'Example Remodeling',
  brandColor: null,
  calculatorId: '66666666-6666-4666-8666-666666666666',
  slug: 'instant-quote',
  name: 'Instant quote',
  config: calcConfig,
  disclaimer:
    'Estimates only, based on your audit numbers and industry benchmarks. Not a guarantee. Results vary.',
  successMessage: 'Thanks. We will be in touch.',
  allowedEmbedOrigins: []
};

function quoteCalculatorSurfaces() {
  const c = publicCalculator;
  const page = (body: string) =>
    shell({ title: c.name, noindex: true, body: `<main>${body}</main>` }).html;
  const est = computeEstimate(c.config, {
    projectType: 'kitchen',
    size: 200,
    finish: 'standard'
  });
  return [
    {
      name: 'quote-calc',
      kind: 'form' as const,
      html: page(renderCalculatorInputs(c, '/calc/example/instant-quote/estimate'))
    },
    {
      name: 'quote-calc-errors',
      kind: 'form' as const,
      html: page(
        renderCalculatorInputs(c, '/calc/example/instant-quote/estimate', {
          projectType: 'kitchen',
          size: '5',
          errors: { size: ['out_of_range'], finish: ['invalid_option'] }
        })
      )
    },
    {
      name: 'quote-calc-result',
      kind: 'form' as const,
      html: page(
        renderCalculatorResult(c, est, '/calc/example/instant-quote/lead', '1700000000000.sig')
      )
    },
    {
      name: 'quote-calc-result-errors',
      kind: 'form' as const,
      html: page(
        renderCalculatorResult(c, est, '/calc/example/instant-quote/lead', '1700000000000.sig', {
          values: { firstName: 'Dana' },
          errors: {
            _contact: ['phone_or_email_required'],
            phone: ['invalid']
          }
        })
      )
    },
    {
      name: 'quote-calc-thanks',
      kind: 'form' as const,
      html: page(renderCalculatorThanks(c, '$20,000 to $40,000'))
    }
  ];
}

/** Every surface and state the checks cover: name -> rendered shell and its weight kind. */
export const SURFACES: {
  name: string;
  kind: 'form' | 'page' | 'survey';
  html: string;
}[] = [
  { name: 'form', kind: 'form', html: formPage().html },
  {
    name: 'form-errors',
    kind: 'form',
    html: formPage({ phone: ['phone'], notes: ['too_long'] }).html
  },
  {
    name: 'form-thanks',
    kind: 'form',
    html: shell({
      title: 'Thank you',
      noindex: true,
      body: '<main><h1>Thank you</h1><p>Thanks. We will be in touch.</p></main>'
    }).html
  },
  { name: 'survey', kind: 'survey', html: renderSurvey(survey, TOKEN).html },
  {
    name: 'survey-errors',
    kind: 'survey',
    html: renderSurvey(survey, TOKEN, {
      experience: 'Please answer this question.'
    }).html
  },
  {
    name: 'survey-thanks',
    kind: 'survey',
    html: renderSurveyThanks(survey.thankYouText, survey.reviewUrl).html
  },
  { name: 'survey-neutral', kind: 'survey', html: renderSurveyNeutral().html },
  ...Object.keys(TEMPLATES).map((k) => ({
    name: `page-${k}`,
    kind: 'page' as const,
    html: renderTemplate(k).html
  })),
  ...quoteCalculatorSurfaces()
];

export const brandOf = (b?: Partial<Brand>): Brand => ({
  ...DEFAULT_BRAND,
  ...b
});
