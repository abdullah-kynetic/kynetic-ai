import { createUnsubscribeToken } from './unsubscribe-token';

// SPEC-6-04 section 7 / A9: every marketing email carries List-Unsubscribe (RFC 8058 one-click),
// a visible footer link and the tenant's physical address. No address or secret means no send.
export type MarketingEnvelope = {
  headers: Record<string, string>;
  footerText: string;
  footerHtml: string;
};

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function buildMarketingEnvelope(i: {
  secret: string | undefined;
  baseUrl: string;
  tenantId: string;
  address: string;
  broadcastId?: string | null;
  businessName: string;
  businessAddress: string | null | undefined;
  replyMailto?: string;
  now?: Date;
}): MarketingEnvelope {
  if (!i.businessAddress?.trim()) throw new Error('marketing email needs a business address');
  const token = createUnsubscribeToken(i.secret, i);
  const base = i.baseUrl.replace(/\/+$/, '');
  const oneClick = `${base}/api/email/unsubscribe?t=${encodeURIComponent(token)}`;
  const page = `${base}/u/${encodeURIComponent(token)}`;
  const list = [`<${oneClick}>`, ...(i.replyMailto ? [`<mailto:${i.replyMailto}>`] : [])].join(
    ', '
  );
  return {
    headers: {
      'List-Unsubscribe': list,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click'
    },
    footerText: `${i.businessName}, ${i.businessAddress}\nUnsubscribe: ${page}`,
    footerHtml: `<p>${esc(i.businessName)}, ${esc(i.businessAddress)}<br><a href="${esc(page)}">Unsubscribe</a></p>`
  };
}
