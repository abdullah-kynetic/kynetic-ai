import { createHash, randomBytes } from 'node:crypto';

/** A link token is 32 random bytes. Only its sha256 is stored; the plain value lives in the sent URL. */
export function newLinkToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, tokenHash: hashLinkToken(token) };
}
export const hashLinkToken = (token: string) =>
  createHash('sha256').update(token).digest('base64url');

/** The visitor address is never stored in the clear on a view row. */
export const hashIp = (ip: string) =>
  createHash('sha256').update(`money-view:${ip}`).digest('base64url').slice(0, 32);

export const sha256Hex = (text: string) => createHash('sha256').update(text).digest('hex');
