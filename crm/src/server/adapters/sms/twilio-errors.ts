// SPEC-1-05: Twilio error code to our error class and a plain reason. Codes are [K] until checked
// against Twilio's current list; an unknown code maps to `unknown` and keeps its raw value.
export type ErrorClass =
  | 'carrier_filtered'
  | 'unreachable'
  | 'landline'
  | 'invalid_number'
  | 'opted_out'
  | 'unregistered'
  | 'provider'
  | 'unknown';

const TABLE: Record<string, { cls: ErrorClass; reason: string }> = {
  '30003': {
    cls: 'unreachable',
    reason: 'The phone could not be reached (off or out of coverage).'
  },
  '30004': { cls: 'carrier_filtered', reason: 'The carrier blocked this message.' },
  '30005': { cls: 'invalid_number', reason: 'The number is unknown or no longer in service.' },
  '30006': { cls: 'landline', reason: 'The number is a landline and cannot receive texts.' },
  '30007': { cls: 'carrier_filtered', reason: 'The carrier filtered this message as spam.' },
  '30008': { cls: 'unknown', reason: 'The carrier returned an unknown error.' },
  '21610': { cls: 'opted_out', reason: 'The person replied STOP to this number.' },
  '21211': { cls: 'invalid_number', reason: 'The number is not valid.' },
  '21214': { cls: 'invalid_number', reason: 'The number cannot receive texts.' },
  '21217': { cls: 'invalid_number', reason: 'The number is not valid.' },
  '21614': { cls: 'invalid_number', reason: 'The number is not a mobile number.' },
  '21408': { cls: 'invalid_number', reason: 'Texting this region is not permitted.' },
  '30032': { cls: 'unregistered', reason: 'The sending number is not registered with carriers.' },
  '30034': { cls: 'unregistered', reason: 'The sending number is not registered with carriers.' }
};

export function classifyTwilioError(code: string | undefined | null): {
  cls: ErrorClass;
  reason: string;
} {
  if (!code)
    return { cls: 'unknown', reason: 'The message failed without a reason from the carrier.' };
  return TABLE[code] ?? { cls: 'unknown', reason: `Unknown carrier error ${code}.` };
}

export const KNOWN_TWILIO_ERROR_CODES = Object.keys(TABLE);
