import { esc } from '@/lib/public-surface/html';
import { isVisible, type FormDefinition } from '../forms/definition';
import type { PublicForm } from '../forms/public';

// SPEC-5-01 and SPEC-5-07: the hosted form as plain HTML. It posts natively (no script needed),
// every control has a visible label above it, and errors sit next to the field plus a summary.

const AUTOCOMPLETE: Record<string, string> = {
  firstName: 'given-name',
  lastName: 'family-name',
  phone: 'tel',
  email: 'email',
  'address.line1': 'street-address',
  'address.city': 'address-level2',
  'address.region': 'address-level1',
  'address.postalCode': 'postal-code'
};

export const ERROR_TEXT: Record<string, string> = {
  required: 'This field is required.',
  phone: 'Enter a valid phone number, for example 555 010 0199.',
  email: 'Enter a valid email address.',
  too_long: 'This answer is too long.',
  invalid_option: 'Choose one of the options.',
  invalid: 'Check this answer.',
  phone_or_email_required: 'Give us a phone number or an email address so we can reach you.',
  stale_token: 'This page has been open for a while. Please reload it and send again.',
  unsupported_business_state: 'We cannot take requests for businesses in this state.'
};

export function errorText(code: string): string {
  return ERROR_TEXT[code] ?? 'Check this answer.';
}

export type FormRenderState = {
  values?: Record<string, string | string[]>;
  ticked?: Record<string, boolean>;
  errors?: Record<string, string[]>;
};

function field(f: FormDefinition['fields'][number], state: FormRenderState): string {
  const id = `f_${f.key}`;
  const err = state.errors?.[f.key]?.[0];
  const hint = f.helpText ? `<p class="hint" id="${id}_h">${esc(f.helpText)}</p>` : '';
  const required = f.required ? ' <span class="note">(required)</span>' : '';
  const described = [f.helpText ? `${id}_h` : '', err ? `${id}_e` : ''].filter(Boolean).join(' ');
  const base =
    `name="${esc(f.key)}"` +
    (f.required ? ' required' : '') +
    (err ? ' aria-invalid="true"' : '') +
    (described ? ` aria-describedby="${described}"` : '');
  const auto =
    f.mapsTo && AUTOCOMPLETE[f.mapsTo] ? ` autocomplete="${AUTOCOMPLETE[f.mapsTo]}"` : '';
  const v = state.values?.[f.key];
  const val = Array.isArray(v) ? v.join(', ') : (v ?? '');
  const errHtml = err
    ? `<p class="err" id="${id}_e"><strong>Problem:</strong> ${esc(errorText(err))}</p>`
    : '';
  const label = (tag = 'label') =>
    tag === 'label'
      ? `<label for="${id}">${esc(f.label)}${required}</label>`
      : `<legend>${esc(f.label)}${required}</legend>`;
  switch (f.type) {
    case 'textarea':
      return `<div>${label()}${hint}<textarea id="${id}" ${base} maxlength="${f.maxLength ?? 2000}">${esc(val)}</textarea>${errHtml}</div>`;
    case 'select':
      return `<div>${label()}${hint}<select id="${id}" ${base}><option value="">Choose one</option>${(
        f.options ?? []
      )
        .map(
          (o) =>
            `<option value="${esc(o.value)}"${val === o.value ? ' selected' : ''}>${esc(o.label)}</option>`
        )
        .join('')}</select>${errHtml}</div>`;
    case 'multiselect': {
      const chosen = new Set(Array.isArray(v) ? v : v ? [v] : []);
      return `<fieldset ${described ? `aria-describedby="${described}"` : ''}>${label('legend')}${hint}${(
        f.options ?? []
      )
        .map(
          (o, i) =>
            `<label class="opt" for="${id}_${i}"><input type="checkbox" id="${id}_${i}" name="${esc(f.key)}" value="${esc(o.value)}"${chosen.has(o.value) ? ' checked' : ''}>${esc(o.label)}</label>`
        )
        .join('')}${errHtml}</fieldset>`;
    }
    case 'phone':
      return `<div>${label()}${hint}<input type="tel" inputmode="tel" id="${id}" ${base}${auto} value="${esc(val)}">${errHtml}</div>`;
    case 'email':
      return `<div>${label()}${hint}<input type="email" inputmode="email" id="${id}" ${base}${auto} value="${esc(val)}">${errHtml}</div>`;
    case 'date':
      return `<div>${label()}${hint}<input type="text" inputmode="numeric" id="${id}" ${base} placeholder="YYYY-MM-DD" value="${esc(val)}">${errHtml}</div>`;
    case 'file':
      // Uploads arrive with SPEC-5-06; until then the field is not offered on a hosted page.
      return '';
    default:
      return `<div>${label()}${hint}<input type="text" id="${id}" ${base}${auto} maxlength="${f.maxLength ?? 200}" value="${esc(val)}">${errHtml}</div>`;
  }
}

export function renderForm(
  form: PublicForm,
  opts: {
    action: string;
    renderToken: string;
    pageUrl: string;
    state?: FormRenderState;
    submitLabel?: string;
  }
): string {
  const state = opts.state ?? {};
  const errs = Object.entries(state.errors ?? {});
  const summary = errs.length
    ? `<div class="err" id="errors" role="alert" tabindex="-1" autofocus><strong>Please fix ${errs.length === 1 ? 'one thing' : `${errs.length} things`} and send again.</strong><ul>${errs
        .map(([k, codes]) => {
          const f = form.definition.fields.find((x) => x.key === k);
          const target = f ? `#f_${esc(k)}` : '#errors';
          return `<li><a href="${target}">${esc(f?.label ?? 'Form')}</a>: ${esc(errorText(codes[0]!))}</li>`;
        })
        .join('')}</ul></div>`
    : '';
  const fields = form.definition.fields.map((f) => field(f, state)).join('');
  const consent = form.definition.consent.blocks
    .map((b) => {
      const w = form.wordings.find((x) => x.key === b.wordingKey);
      if (!w) return '';
      const id = `c_${esc(b.wordingKey)}`;
      const err = state.errors?.[`consent.${b.wordingKey}`]?.[0];
      return `<div class="card"><label class="opt" for="${id}"><input type="checkbox" id="${id}" name="consent_${esc(b.wordingKey)}" value="1"${state.ticked?.[b.wordingKey] ? ' checked' : ''}><span>${esc(w.text)}</span></label>${err ? `<p class="err"><strong>Problem:</strong> ${esc(errorText(err))}</p>` : ''}<p class="note">Optional. You can still send this form without ticking.</p></div>`;
    })
    .join('');
  return (
    summary +
    `<form method="post" action="${esc(opts.action)}" novalidate>` +
    `<input type="hidden" name="_t" value="${esc(opts.renderToken)}">` +
    `<input type="hidden" name="pageUrl" value="${esc(opts.pageUrl)}">` +
    `<div class="hp" aria-hidden="true"><label for="hp_website">Leave this empty</label><input type="text" id="hp_website" name="_hp" tabindex="-1" autocomplete="off"></div>` +
    fields +
    consent +
    `<p><button type="submit">${esc(opts.submitLabel ?? 'Send')}</button></p></form>`
  );
}

/** Drops values for fields the logic hides: without script every field is visible, so the server decides. */
export function postedToValues(
  def: FormDefinition,
  data: FormData
): {
  values: Record<string, string | string[]>;
  consent: Record<string, boolean>;
} {
  const values: Record<string, string | string[]> = {};
  for (const f of def.fields) {
    if (f.type === 'file') continue;
    const all = data.getAll(f.key).filter((x): x is string => typeof x === 'string');
    if (f.type === 'multiselect') {
      if (all.length) values[f.key] = all;
    } else if (all[0]) values[f.key] = all[0];
  }
  for (const f of def.fields) if (!isVisible(def, f, values)) delete values[f.key];
  const consent: Record<string, boolean> = {};
  for (const b of def.consent.blocks)
    consent[b.wordingKey] = data.get(`consent_${b.wordingKey}`) === '1';
  return { values, consent };
}
