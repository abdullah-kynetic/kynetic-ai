// SPEC-1-11: SMS segment estimate. GSM-7 is 160 chars single, 153 per part; UCS-2 is 70 and 67 [K].
const GSM7 =
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
const GSM7_EXT = '^{}\\[~]|€\f';

export function isGsm7(body: string): boolean {
  for (const ch of body) if (!GSM7.includes(ch) && !GSM7_EXT.includes(ch)) return false;
  return true;
}

export function countSegments(body: string): number {
  if (body.length === 0) return 1;
  if (isGsm7(body)) {
    // Extension characters take two septets.
    let units = 0;
    for (const ch of body) units += GSM7_EXT.includes(ch) ? 2 : 1;
    return units <= 160 ? 1 : Math.ceil(units / 153);
  }
  const units = [...body].reduce((n, ch) => n + (ch.codePointAt(0)! > 0xffff ? 2 : 1), 0);
  return units <= 70 ? 1 : Math.ceil(units / 67);
}
