// SPEC-PR-04. A visible flag, never a block, when a system that needs documented consent is selected
// and consent is not confirmed on file.
export const CONSENT_LABEL = 'Needs documented consent';

export type ConsentFlag = { key: string; name: string; message: string };

export function consentFlags(input: {
  selected: { key: string; name: string; needsConsent: boolean }[];
  consentOnFile: boolean;
}): ConsentFlag[] {
  if (input.consentOnFile) return [];
  return input.selected
    .filter((s) => s.needsConsent)
    .map((s) => ({
      key: s.key,
      name: s.name,
      message: `${s.name} ${CONSENT_LABEL.toLowerCase()}. None is confirmed on file. This is a flag, not a block.`
    }));
}
