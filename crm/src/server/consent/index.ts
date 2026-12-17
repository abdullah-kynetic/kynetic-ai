export { canContact, type CanContactOpts } from './can-contact';
export {
  addDncEntry,
  recordConsent,
  revokeConsent,
  type AddDncInput,
  type RecordConsentInput,
  type RevokeConsentInput
} from './record';
export {
  CONSENT_CHANNELS,
  type ConsentChannel,
  type ConsentRunOpts,
  type ContactDecision,
  type DenyReason
} from './types';
export { DEFAULT_WINDOW, type QuietWindow } from './quiet-hours';
export {
  exportConsentEvidence,
  loadConsentEvidence,
  renderConsentEvidencePdf,
  type ConsentEvidence
} from './evidence';
