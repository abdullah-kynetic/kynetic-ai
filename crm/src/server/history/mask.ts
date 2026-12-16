// Masks phone numbers and email addresses inside free text (DN-23: partners see masked contact data).
const EMAIL = /([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;
const PHONE = /\+?\d[\d\s().-]{7,}\d/g;

export function maskText(text: string): string {
  return text
    .replace(EMAIL, (_m, first: string, domain: string) => `${first}***@${domain}`)
    .replace(PHONE, (m) => {
      const digits = m.replace(/\D/g, '');
      return digits.length >= 9 ? `***${digits.slice(-2)}` : m;
    });
}

/** Masks a stored phone or email value as a whole. */
export function maskValue(value: string): string {
  return value.includes('@') ? maskText(value) : `***${value.replace(/\D/g, '').slice(-2)}`;
}
