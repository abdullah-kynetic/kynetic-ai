import type { TemplateBlock } from './template-blocks';

// SPEC-6-05 section 10: three ready-made layouts for an empty templates list. Each keeps the footer
// (marketing). The approved HTML of each lives in tests/unit/__snapshots__ (SPEC-6-05-A11).

export type StarterKey = 'announcement' | 'offer' | 'review_request';

export type Starter = {
  key: StarterKey;
  label: string;
  name: string;
  subject: string;
  preheader: string;
  blocks: TemplateBlock[];
};

export const STARTERS: readonly Starter[] = [
  {
    key: 'announcement',
    label: 'Announcement',
    name: 'Announcement',
    subject: 'News from {{business_name}}',
    preheader: 'A quick update for our customers',
    blocks: [
      { type: 'heading', text: 'A quick update', level: 1 },
      {
        type: 'text',
        text: 'Hi {{first_name}},\n\nWe wanted to let you know about something new at **{{business_name}}**.'
      },
      {
        type: 'text',
        text: 'Write the details here: what changed, when, and what it means for them.'
      },
      {
        type: 'button',
        text: 'Read more',
        url: 'https://www.example.com',
        color: '#1f4fd8',
        textColor: '#ffffff'
      },
      { type: 'divider' },
      { type: 'footer' }
    ]
  },
  {
    key: 'offer',
    label: 'Offer',
    name: 'Seasonal offer',
    subject: 'An offer for you, {{first_name}}',
    preheader: 'For a limited time',
    blocks: [
      { type: 'heading', text: 'A seasonal offer', level: 1 },
      {
        type: 'text',
        text: 'Hi {{first_name}},\n\nFor a limited time, *describe the offer here*.'
      },
      {
        type: 'columns2',
        left: [
          { type: 'heading', text: 'What you get', level: 2 },
          { type: 'text', text: 'List what is included.' }
        ],
        right: [
          { type: 'heading', text: 'Until when', level: 2 },
          { type: 'text', text: 'Give the end date.' }
        ]
      },
      { type: 'spacer', height: 16 },
      {
        type: 'button',
        text: 'Book now',
        url: 'https://www.example.com',
        color: '#1f4fd8',
        textColor: '#ffffff'
      },
      { type: 'footer' }
    ]
  },
  {
    key: 'review_request',
    label: 'Review request',
    name: 'Review request',
    subject: 'How did we do, {{first_name}}?',
    preheader: 'Your feedback helps us',
    blocks: [
      { type: 'heading', text: 'Thank you for choosing us', level: 1 },
      {
        type: 'text',
        text: 'Hi {{first_name}},\n\nThank you for working with {{business_name}}. Would you take a minute to tell others how it went?'
      },
      {
        type: 'button',
        text: 'Leave a review',
        url: 'https://www.example.com',
        color: '#1f4fd8',
        textColor: '#ffffff'
      },
      {
        type: 'text',
        text: 'If anything was not right, just reply to this email.'
      },
      { type: 'footer' }
    ]
  }
];

export function starter(key: StarterKey): Starter {
  const s = STARTERS.find((x) => x.key === key);
  if (!s) throw new Error(`unknown starter ${key}`);
  return s;
}
