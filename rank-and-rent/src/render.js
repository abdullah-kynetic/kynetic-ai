// Turns one validated site config into static files: index.html, sitemap.xml, robots.txt.
import { URL_PLACEHOLDER, formatPhone, telHref } from './config.js';

export const DISCLOSURE =
  'We connect you with a local licensed provider. We are a referral service, not the contractor.';
export const FOOTER_DISCLOSURE =
  'This website is a referral service. We are not the contractor and we do not perform the work. ' +
  'We connect you with a local licensed provider who sets their own prices and does the job. ' +
  'We are not affiliated with any one business named or implied on this page.';

/** @param {string} s */
export function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** JSON for a script tag: stop "</script>" and HTML comments from ending the block. */
function safeJson(obj) {
  return JSON.stringify(obj).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

const CSS = `
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;font:17px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:#1d2125;background:#fff}
main,header .in,footer .in{max-width:760px;margin:0 auto;padding:0 18px}
.example{background:#fff3cd;color:#4d3b00;border-bottom:2px solid #e0b100;padding:10px 18px;font-size:15px;text-align:center}
.disclosure{background:#eef2f6;border-bottom:1px solid #c9d2db;padding:10px 18px;font-size:15px;text-align:center}
header.hero{padding:28px 0 24px}
h1{font-size:clamp(1.7rem,6vw,2.4rem);line-height:1.15;margin:0 0 12px}
h2{font-size:1.35rem;line-height:1.25;margin:0 0 10px}
section{padding:22px 0;border-top:1px solid #e5e8eb}
.call{display:block;text-align:center;background:#0b6b3a;color:#fff;text-decoration:none;font-weight:700;font-size:1.3rem;padding:18px 16px;border-radius:10px;margin:18px 0 6px;min-height:56px}
.call small{display:block;font-weight:400;font-size:.9rem;opacity:.95}
.call:focus-visible,button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible,summary:focus-visible{outline:3px solid #1a5fd0;outline-offset:2px}
ul.plain{margin:0;padding-left:20px}
ul.plain li{margin:6px 0}
ul.areas{list-style:none;padding:0;margin:0;display:flex;flex-wrap:wrap;gap:8px}
ul.areas li{background:#f1f3f5;border-radius:999px;padding:6px 14px;font-size:15px}
details{border:1px solid #d5dae0;border-radius:8px;margin:8px 0;padding:0 14px}
summary{cursor:pointer;font-weight:600;padding:12px 0;min-height:44px}
details p{margin:0 0 14px}
label{display:block;font-weight:600;margin:12px 0 4px}
input,select,textarea{width:100%;font:inherit;padding:12px;border:1px solid #8b949e;border-radius:8px;min-height:48px;background:#fff;color:inherit}
textarea{min-height:96px}
button.submit{margin-top:16px;width:100%;font:inherit;font-weight:700;font-size:1.1rem;background:#1d2125;color:#fff;border:0;border-radius:10px;padding:14px;min-height:52px;cursor:pointer}
.note{font-size:14px;color:#4a5560}
#form-result{margin-top:14px;padding:14px;border-radius:8px;background:#e8f4ec;border:1px solid #9bc9aa}
footer{background:#f5f6f7;border-top:1px solid #d5dae0;padding:22px 0 96px;font-size:14px;color:#2e353b}
.sticky{display:none}
@media (max-width:720px){
 .sticky{display:block;position:fixed;left:0;right:0;bottom:0;z-index:10;background:#0b6b3a;color:#fff;text-align:center;text-decoration:none;font-weight:700;font-size:1.15rem;padding:16px 12px calc(16px + env(safe-area-inset-bottom));box-shadow:0 -2px 8px rgba(0,0,0,.25)}
}
@media (min-width:721px){footer{padding-bottom:28px}}
`.replace(/\n/g, '');

// Tiny script: no libraries, no third-party calls. It only talks to the endpoint written into
// the form's data-endpoint attribute at build time, which exists only when the build was
// started with RR_FORM_ENABLED=1 and RR_FORM_ENDPOINT set.
const SCRIPT = `
(function(){
var f=document.getElementById('lead-form');if(!f)return;
var out=document.getElementById('form-result');
f.addEventListener('submit',function(e){
e.preventDefault();
var ep=f.getAttribute('data-endpoint');
var show=function(msg){out.textContent=msg;out.hidden=false;};
if(!ep){show(f.getAttribute('data-msg-off'));f.reset();return;}
var data={};new FormData(f).forEach(function(v,k){data[k]=String(v);});
data.page=location.pathname;
fetch(ep,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
.then(function(r){if(!r.ok)throw new Error('bad status');show(f.getAttribute('data-msg-on'));f.reset();})
.catch(function(){show(f.getAttribute('data-msg-fail'));});
});
})();
`.trim();

/**
 * @typedef {Object} RenderOptions
 * @property {string} [formEndpoint] Endpoint URL for the form. Leave empty to send nothing.
 */

/**
 * @param {import('./config.js').SiteConfig} c
 * @param {RenderOptions} [options]
 */
export function renderPage(c, options = {}) {
  const heading = `${c.service} in ${c.town}, ${c.state}`;
  const title = `${heading} | Request a Local Provider`;
  const description = `Need ${c.service.toLowerCase()} in ${c.town}, ${c.state}? Call or send a request and we will connect you with a local provider. Referral service, not the contractor.`;
  const phoneText = formatPhone(c.phone);
  const tel = telHref(c.phone);
  const hasUrl = c.site_url !== URL_PLACEHOLDER;
  const canonical = hasUrl ? c.site_url.replace(/\/?$/, '/') : null;
  const endpoint = options.formEndpoint || '';

  const callLabel = `Call ${phoneText}`;
  const faqJson = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage',
        name: title,
        description,
        ...(canonical ? { url: canonical } : {}),
      },
      {
        '@type': 'FAQPage',
        mainEntity: c.faqs.map((f) => ({
          '@type': 'Question',
          name: f.q,
          acceptedAnswer: { '@type': 'Answer', text: f.a },
        })),
      },
    ],
  };

  const msgOn = 'Thanks. Your request was sent. A local provider can follow up with you. For the fastest help, call ' + phoneText + '.';
  const msgOff = 'Thanks. This page is not connected to a provider yet, so nothing was sent. Please use the call button: ' + phoneText + '.';
  const msgFail = 'Sorry, your request could not be sent. Please use the call button: ' + phoneText + '.';

  const exampleBanner = c.example
    ? `<div class="example" role="note"><strong>Example site.</strong> This page is a template example. It is not a live service and the phone number is a placeholder.</div>`
    : '';

  const servicesHtml = c.services
    .map((s) => `<li><strong>${esc(s.name)}</strong>${s.description ? ` &ndash; ${esc(s.description)}` : ''}</li>`)
    .join('\n');
  const areasHtml = c.service_areas.map((a) => `<li>${esc(a)}</li>`).join('');
  const faqHtml = c.faqs.map((f) => `<details><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
${canonical ? `<link rel="canonical" href="${esc(canonical)}">\n` : ''}<meta name="robots" content="${c.noindex ? 'noindex,nofollow' : 'index,follow'}">
<style>${CSS}</style>
<script type="application/ld+json">${safeJson(faqJson)}</script>
</head>
<body>
${exampleBanner}
<div class="disclosure" role="note">${esc(DISCLOSURE)}</div>
<header class="hero"><div class="in">
<h1>${esc(heading)}</h1>
<p>${esc(c.intro)}</p>
<a class="call" id="call-top" href="${esc(tel)}">${esc(callLabel)}<small>Tap to call</small></a>
</div></header>
<main>
<section aria-labelledby="services-h"><h2 id="services-h">What you can ask about</h2>
<ul class="plain">
${servicesHtml}
</ul></section>
<section aria-labelledby="areas-h"><h2 id="areas-h">Areas we can help with</h2>
<ul class="areas">${areasHtml}</ul></section>
<section aria-labelledby="faq-h"><h2 id="faq-h">Questions</h2>
${faqHtml}
</section>
<section id="request" aria-labelledby="req-h"><h2 id="req-h">Request a call back</h2>
<form id="lead-form" method="get" action="#request" data-endpoint="${esc(endpoint)}" data-msg-on="${esc(msgOn)}" data-msg-off="${esc(msgOff)}" data-msg-fail="${esc(msgFail)}">
<label for="f-name">Your name</label>
<input id="f-name" name="name" type="text" autocomplete="name" required>
<label for="f-phone">Your phone number</label>
<input id="f-phone" name="phone" type="tel" autocomplete="tel" inputmode="tel" required>
<label for="f-need">What do you need?</label>
<textarea id="f-need" name="need" required></textarea>
<label for="f-town">Your town</label>
<input id="f-town" name="town" type="text" value="${esc(c.town)}" required>
<button class="submit" type="submit">Send request</button>
<p class="note">${endpoint ? 'If you send this form, your request may be shared with a local provider so they can contact you.' : 'This form is not connected to anyone yet. Use the call button to reach a provider.'} Do not enter payment or sensitive personal details.</p>
<div id="form-result" role="status" aria-live="polite" hidden></div>
</form>
<noscript><p class="note">The form needs JavaScript. Please use the call button instead: ${esc(phoneText)}.</p></noscript>
</section>
</main>
<footer><div class="in">
<p><strong>Referral service disclosure.</strong> ${esc(FOOTER_DISCLOSURE)}</p>
<p>${esc(heading)}. ${c.example ? 'Example site: not a live service.' : ''}</p>
</div></footer>
<a class="sticky" id="call-sticky" href="${esc(tel)}">${esc(callLabel)}</a>
<script>${SCRIPT}</script>
</body>
</html>
`;
}

/** @param {import('./config.js').SiteConfig} c */
export function renderSitemap(c) {
  if (c.site_url === URL_PLACEHOLDER) {
    return `<?xml version="1.0" encoding="UTF-8"?>\n<!-- site_url is still a placeholder, so there is no address to list yet. -->\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>\n`;
  }
  const loc = c.site_url.replace(/\/?$/, '/');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n<url><loc>${esc(loc)}</loc></url>\n</urlset>\n`;
}

/** @param {import('./config.js').SiteConfig} c */
export function renderRobots(c) {
  if (c.noindex) return 'User-agent: *\nDisallow: /\n';
  const lines = ['User-agent: *', 'Allow: /'];
  if (c.site_url !== URL_PLACEHOLDER) lines.push(`Sitemap: ${c.site_url.replace(/\/?$/, '/')}sitemap.xml`);
  return lines.join('\n') + '\n';
}
