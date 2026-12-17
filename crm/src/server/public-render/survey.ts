import { esc, safeHref, shell, type Shell } from '@/lib/public-surface/html';
import type { PublicSurvey } from '../surveys';
import type { SurveyQuestion } from '../surveys/definition';

// SPEC-5-04 section 10. All questions in one scroll, 44 px targets, ratings are labelled radio groups.

const RATING_WORDS = ['Poor', 'Fair', 'Okay', 'Good', 'Great'];

function question(q: SurveyQuestion, errors: Record<string, string>): string {
  const id = `q_${q.key}`;
  const req = q.required ? ' <span class="note">(required)</span>' : '';
  const err = errors[q.key]
    ? `<p class="err" id="${id}_e"><strong>Problem:</strong> ${esc(errors[q.key])}</p>`
    : '';
  const radios = (items: { value: string; label: string }[]) =>
    `<fieldset><legend>${esc(q.label)}${req}</legend>${items
      .map(
        (o, i) =>
          `<label class="opt" for="${id}_${i}"><input type="radio" id="${id}_${i}" name="${esc(q.key)}" value="${esc(o.value)}"${q.required && i === 0 ? ' required' : ''}>${esc(o.label)}</label>`
      )
      .join('')}${err}</fieldset>`;
  switch (q.type) {
    case 'rating_5':
      return radios(
        RATING_WORDS.map((w, i) => ({ value: String(i + 1), label: `${i + 1}. ${w}` }))
      );
    case 'nps_10':
      return radios(Array.from({ length: 11 }, (_, i) => ({ value: String(i), label: String(i) })));
    case 'yes_no':
      return radios([
        { value: '1', label: 'Yes' },
        { value: '0', label: 'No' }
      ]);
    case 'single_select':
      return radios((q.options ?? []).map((o) => ({ value: o, label: o })));
    default:
      return `<div><label for="${id}">${esc(q.label)}${req}</label><textarea id="${id}" name="${esc(q.key)}" maxlength="1000"${q.required ? ' required' : ''}></textarea>${err}</div>`;
  }
}

export function renderSurvey(
  survey: PublicSurvey,
  token: string,
  errors: Record<string, string> = {}
): Shell {
  const summary = Object.keys(errors).length
    ? `<div class="err" id="errors" role="alert" tabindex="-1" autofocus><strong>Please answer the required questions.</strong></div>`
    : '';
  return shell({
    title: `Quick survey | ${survey.businessName}`,
    noindex: true,
    body:
      `<main><h1>How did we do?</h1><p>${esc(survey.businessName)} would like your honest answers. It takes under a minute.</p>` +
      summary +
      `<form method="post" action="/s/${esc(token)}" novalidate>` +
      survey.questions.map((q) => question(q, errors)).join('') +
      `<p><button type="submit">Send my answers</button></p></form></main>`
  });
}

export function renderSurveyThanks(thankYou: string, reviewUrl: string | null): Shell {
  // The review link is shown to every respondent, whatever they scored (no gating).
  return shell({
    title: 'Thank you',
    noindex: true,
    body:
      `<main><h1>Thank you</h1><p>${esc(thankYou)}</p>` +
      (reviewUrl
        ? `<p><a class="btn" href="${esc(safeHref(reviewUrl))}" rel="noopener noreferrer">Leave a Google review</a></p>`
        : '') +
      `</main>`
  });
}

/** One page for unknown, expired, used, suspended and module-off links, so none can be told apart. */
export function renderSurveyNeutral(): Shell {
  return shell({
    title: 'This link has a problem',
    noindex: true,
    body: `<main><h1>This link has a problem</h1><p>It may have expired or already been used. If you think this is a mistake, contact the business that sent it.</p></main>`
  });
}
