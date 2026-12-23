import { esc } from '@/lib/public-surface/html';
import { formatDollars, type Estimate } from '../quote-calculator/config';
import type { PublicCalculator } from '../quote-calculator/public';

// SPEC-S4-A5. Plain HTML, no script. Every control has a visible label, errors sit by the field plus a
// summary, and the not-a-guarantee line is shown with every estimate.

const ERROR_TEXT: Record<string, string> = {
  invalid_option: 'Choose one of the options.',
  invalid: 'Check this answer.',
  out_of_range: 'Enter a size inside the range shown.',
  phone_or_email_required: 'Give us a phone number or an email address so we can reach you.',
  stale_token: 'This page has been open for a while. Please start again.'
};
const errorText = (c: string) => ERROR_TEXT[c] ?? 'Check this answer.';

export type CalcInputState = {
  projectType?: string;
  size?: string;
  finish?: string;
  errors?: Record<string, string[]>;
};

function summary(errors: Record<string, string[]> | undefined): string {
  const list = Object.entries(errors ?? {});
  if (!list.length) return '';
  return `<div class="err" role="alert"><strong>Please fix this:</strong><ul>${list
    .map(([k, v]) => `<li>${esc(k.replace(/^_/, ''))}: ${esc(errorText(v[0] ?? ''))}</li>`)
    .join('')}</ul></div>`;
}

const fieldErr = (id: string, errors: Record<string, string[]> | undefined, k: string) =>
  errors?.[k]?.[0]
    ? `<p class="err" id="${id}_e"><strong>Problem:</strong> ${esc(errorText(errors[k]![0]!))}</p>`
    : '';

export function renderCalculatorInputs(
  calc: PublicCalculator,
  action: string,
  state: CalcInputState = {}
): string {
  const e = state.errors;
  const types = calc.config.projectTypes
    .map(
      (p) =>
        `<option value="${esc(p.key)}"${state.projectType === p.key ? ' selected' : ''}>${esc(p.label)}</option>`
    )
    .join('');
  const sized = calc.config.projectTypes.filter((p) => p.unit !== 'flat');
  const sizeHint = sized.length
    ? `<p class="hint" id="c_size_h">Leave blank for a fixed-price project. Sizes: ${sized
        .map((p) => `${esc(p.label)} ${p.minSize} to ${p.maxSize} ${esc(p.unitLabel ?? p.unit)}`)
        .join('; ')}.</p>`
    : '';
  const finishes = calc.config.finishLevels
    .map(
      (f, i) =>
        `<label class="opt"><input type="radio" name="finish" value="${esc(f.key)}"${
          state.finish === f.key || (!state.finish && i === 0) ? ' checked' : ''
        }> ${esc(f.label)}</label>`
    )
    .join('');
  return (
    `<h1>${esc(calc.config.headline)}</h1>` +
    summary(e) +
    `<form method="post" action="${esc(action)}">` +
    `<div><label for="c_type">Project type</label>` +
    `<select id="c_type" name="projectType" required${e?.projectType ? ' aria-invalid="true" aria-describedby="c_type_e"' : ''}>` +
    `<option value="">Choose one</option>${types}</select>${fieldErr('c_type', e, 'projectType')}</div>` +
    `<div><label for="c_size">Size</label>${sizeHint}` +
    `<input type="text" inputmode="decimal" id="c_size" name="size" value="${esc(state.size ?? '')}" aria-describedby="c_size_h${e?.size ? ' c_size_e' : ''}"${e?.size ? ' aria-invalid="true"' : ''}>` +
    `${fieldErr('c_size', e, 'size')}</div>` +
    `<fieldset><legend>Finish level</legend>${finishes}${fieldErr('c_fin', e, 'finish')}</fieldset>` +
    `<p><button type="submit">See my estimate</button></p></form>` +
    `<p class="note">${esc(calc.disclaimer)}</p>`
  );
}

export function renderCalculatorResult(
  calc: PublicCalculator,
  estimate: Estimate,
  action: string,
  token: string,
  state: {
    values?: Record<string, string>;
    errors?: Record<string, string[]>;
  } = {}
): string {
  const type = calc.config.projectTypes.find((p) => p.key === estimate.projectType);
  const finish = calc.config.finishLevels.find((f) => f.key === estimate.finish);
  const v = state.values ?? {};
  const e = state.errors;
  const text = (name: string, label: string, type: string, auto: string) =>
    `<div><label for="l_${name}">${label}</label><input type="${type}" id="l_${name}" name="${name}" autocomplete="${auto}" value="${esc(v[name] ?? '')}"${e?.[name] ? ` aria-invalid="true" aria-describedby="l_${name}_e"` : ''}>${fieldErr(`l_${name}`, e, name)}</div>`;
  return (
    `<h1>Your estimate</h1>` +
    `<div class="card"><p class="note">${esc(type?.label ?? '')}${
      estimate.size ? `, ${estimate.size} ${esc(type?.unitLabel ?? type?.unit ?? '')}` : ''
    }, ${esc(finish?.label ?? '')} finish</p>` +
    `<p><strong>${esc(formatDollars(estimate.low))} to ${esc(formatDollars(estimate.high))}</strong></p>` +
    `<p class="note">${esc(calc.disclaimer)}</p></div>` +
    `<h2>Want a firm quote?</h2>` +
    summary(e) +
    `<form method="post" action="${esc(action)}">` +
    `<input type="hidden" name="projectType" value="${esc(estimate.projectType)}">` +
    `<input type="hidden" name="size" value="${estimate.size || ''}">` +
    `<input type="hidden" name="finish" value="${esc(estimate.finish)}">` +
    `<input type="hidden" name="_t" value="${esc(token)}">` +
    `<div class="hp" aria-hidden="true"><label for="l_hp">Leave this empty</label><input type="text" id="l_hp" name="_hp" tabindex="-1" autocomplete="off"></div>` +
    text('firstName', 'First name', 'text', 'given-name') +
    text('phone', 'Phone', 'tel', 'tel') +
    text('email', 'Email', 'email', 'email') +
    `<p class="hint">Give a phone number or an email address. Sending this asks us to follow up about this estimate only.</p>` +
    `<p><button type="submit">Send my details</button></p></form>`
  );
}

export function renderCalculatorThanks(calc: PublicCalculator, range: string): string {
  return (
    `<h1>Thank you</h1><p>${esc(calc.successMessage)}</p>` +
    `<div class="card"><p><strong>${esc(range)}</strong></p><p class="note">${esc(calc.disclaimer)}</p></div>`
  );
}
