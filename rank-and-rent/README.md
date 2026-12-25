# Rank and rent page template

A small tool that turns one config file per site into a fast, static, one-page lead site.

The idea: find a service and town where many people search and few businesses show up, put up one honest page, forward calls from a tracking number, and later rent the calls to a local owner. This folder is only the page template and generator. The demand research that picks the real service and town pairs is separate, so the two configs here are examples.

Status: built and tested, **not deployed anywhere**. Nothing here sends, posts or publishes.

## What a page has

- Headline with the service and town, a big tap-to-call button at the top, and a sticky call bar on phones.
- A referral-service disclosure at the top and in the footer: "We connect you with a local provider. We are a referral service, not the contractor."
- Services, service areas, FAQs and a simple request form (name, phone, what they need, town).
- Title, meta description, one H1, canonical link, `sitemap.xml`, `robots.txt`, and a per-site `noindex` switch.
- Structured data uses only `WebPage` and `FAQPage`, and only for FAQs that are visible on the page. No `LocalBusiness`.
- About 9 KB per page, CSS inlined, no images, no third-party scripts, about 25 lines of your own JavaScript.

The template never invents reviews, ratings, years in business, license numbers, addresses, staff, photos or "family owned" claims. The build also rejects config text that contains those kinds of claims.

## Requirements

Node 18 or newer. There are no runtime dependencies. `npm install` only adds TypeScript for the type check.

## Add a site

1. Copy `sites/laredo-crane-rental.json` to `sites/<your-site>.json`. Use lowercase letters, numbers and dashes. The file name becomes the folder name.
2. Edit the fields:

| Field | Required | Notes |
|---|---|---|
| `service` | yes | For example "Crane Rental". |
| `town`, `state` | yes | State is a two-letter capital code. |
| `phone` | yes | A 10 digit US number, or exactly `[TRACKING NUMBER]` until a real tracking number exists. |
| `site_url` | yes | A full `https://` address, or exactly `[SITE URL]`. Used for the canonical link and sitemap. |
| `intro` | yes | One or two plain sentences. |
| `services` | yes | List of `{ "name", "description" }`. |
| `service_areas` | yes | Nearby towns. |
| `faqs` | yes | List of `{ "q", "a" }`. |
| `example` | no | `true` adds a visible "Example site" note. |
| `noindex` | no | `true` adds a noindex tag and blocks crawlers in `robots.txt`. |

A site that is not an example and is indexable cannot keep a placeholder phone or address. The build stops with a message.

## Build

```
cd rank-and-rent
npm install      # only for the type check
npm run build    # sites/*.json -> dist/<site>/{index.html,sitemap.xml,robots.txt}
```

The build checks every config first. If any config is bad it prints each problem and writes nothing. Placeholder phone or address only produce a warning.

Other commands: `npm test`, `npm run lint`, `npm run typecheck`, and `npm run check` for all of them plus the build.

## Preview locally

```
npm run build
npm run preview          # http://127.0.0.1:4173/ , lists every built site
```

## The request form

By default the form sends nothing. After a visitor presses Send, the page shows a thank-you that says nothing was sent and points to the call button.

Two ways to turn it on, both off unless you ask:

- **Local file, for testing:** `RR_FORM_ENABLED=1 RR_FORM_ENDPOINT=/__lead npm run build`, then `npm run preview -- --collect`. Submissions are saved to `data/leads.local.json` on your machine. `data/` is git-ignored because it holds personal details. Never commit it.
- **Webhook:** `RR_FORM_ENABLED=1 RR_FORM_ENDPOINT=https://your-webhook npm run build`. The page posts JSON to that address. The address is written into the public HTML, so use one you are fine with being visible, and one that accepts cross-origin posts.

No email, SMS or form service is built in. The webhook address comes from the environment at build time and is never stored in a config file.

## How it would be hosted later (not done)

Each folder in `dist/` is plain static files. Any free static host can serve them, for example Cloudflare Pages or GitHub Pages: one project per site, pointed at `dist/<site>`, with its own domain. No host, domain or DNS has been set up or changed, and nothing has been deployed.

## What is still open

- Real service and town pairs, from the separate demand research. The two configs are examples, not research picks.
- A real tracking number per site, and where calls forward to.
- Privacy and terms pages, and the right wording for call recording and text consent. Have counsel review before any site goes live. The form note is short and is not legal text.
- Where form submissions go in production (webhook target), and who may see them.
- Hosting, domains and Search Console. Not started.
- Whether this should be its own repo. It lives in `rank-and-rent/` for now and shares nothing with `site/` or `crm/`, so it can be split out with `git subtree split` or a plain copy.
- The disclosure wording is fixed (decision 2026-12-25): "We connect you with a local provider. We are a referral service, not the contractor." Do not add claims about licenses or credentials for the site or any provider.

## Portal stack

Each site can run as a tenant of the Kynetic portal (lead intake, call records, AI flows, receptionist config, rank tracking, monthly proof report). See `docs/rank-and-rent/STACK.md`.
