// SPEC-5-01: plain words for the codes the form builder gets back. Shared by the server and the builder.

const PUBLISH_PROBLEM_TEXT: Record<string, string> = {
  map_phone_or_email: 'Map one field to Phone or Email so the lead can be reached.'
};

/** A publish problem in plain words, for the blocking list. */
export function publishProblemText(code: string): string {
  if (code.startsWith('missing_wording:'))
    return `The consent wording "${code.slice(16)}" does not exist yet.`;
  if (code.startsWith('forbidden_label:'))
    return `Remove the field "${code.slice(16)}": forms must not ask for card or social security numbers.`;
  if (code.startsWith('wording_channel:'))
    return `The consent wording "${code.slice(16)}" is for a different channel.`;
  return PUBLISH_PROBLEM_TEXT[code] ?? `Fix this before publishing (${code}).`;
}

const DEFINITION_ERROR_TEXT: Record<string, string> = {
  duplicate_key: 'two fields have the same key',
  duplicate_target: 'two fields are mapped to the same lead detail',
  options_required: 'a choice field needs at least two options',
  file_options_only: 'PDF and file count settings are only for file fields',
  logic_forward_reference: 'a show rule points at a later field',
  logic_duplicate: 'a field has two show rules',
  duplicate_wording: 'the same consent wording is used twice'
};

/** One builder save error, such as `fields.2.key` with `duplicate_key`, in plain words. */
export function definitionErrorText(path: string, code: string): string {
  const m = /^fields\.(\d+)(?:\.(\w+))?/.exec(path);
  const where = m ? `Field ${Number(m[1]) + 1}${m[2] ? ` (${m[2]})` : ''}` : 'Form';
  return `${where}: ${DEFINITION_ERROR_TEXT[code] ?? code}.`;
}
