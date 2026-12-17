# AA Auto Body Shop website

Static Next.js site for AA Auto Body Shop, 11310 Newkirk St Ste B, Dallas, TX 75229. English at `/`, Spanish at `/es/`. Hosted on Cloudflare Pages.

## Build

```
npm ci
npm run build        # runs scripts/optimize-images.mjs first, then exports to out/
```

`out/` is the whole site. The estimate form backend is `functions/api/estimate.ts`, a Cloudflare Pages Function that deploys with the site.

## Settings

See `.env.example`. Nothing secret belongs in this repo.

| Setting | Where | What it does |
|---|---|---|
| `NEXT_PUBLIC_SITE_URL` | build | Canonical domain. Default `https://aaautobodytx.com`. |
| `NEXT_PUBLIC_INDEXABLE` | build | `false` until go-live. Controls the robots meta tag and robots.txt. |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | build | Optional spam check widget on the form. |
| `NEXT_PUBLIC_CF_BEACON` | build | Optional Cloudflare Web Analytics token. |
| `TURNSTILE_SECRET`, `RESEND_API_KEY` | runtime secret | Form spam check and email sending. |
| `MAIL_TO`, `MAIL_FROM` | runtime variable | Where estimate requests go, and the verified sender. |
| `PHOTOS` | R2 binding | Private photo storage. Add a 90 day delete rule on the bucket. |

If the form settings are missing, `/api/estimate` answers 503 and the form tells the customer to call or text. Nothing is lost silently.

## Deploy a preview (stays hidden from search)

```
npm run build
npx wrangler pages deploy out --project-name carrepair-demo --branch aa-preview
```

The preview stays out of search in three ways: the robots meta tag, robots.txt, and an `X-Robots-Tag` header on every `*.pages.dev` address (`public/_headers`).

## Where things live

* `lib/site.ts`: name, phone, address, hours, links, and feature flags (Saturday line, footer credit).
* `lib/content/en.ts`, `lib/content/es.ts`: every word on the site. The Spanish file must match the English file's shape, which TypeScript checks.
* `lib/content/reviews.ts`: real Google reviews, quoted word for word.
* `lib/routes.ts`: every URL in both languages.
* `lib/seo.ts`, `lib/schema.ts`: titles, canonicals, hreflang, Open Graph and JSON-LD.
* `app/(en)`, `app/(es)`: thin route files. `app/sitemap.ts`, `app/robots.ts`, `app/llms.txt/route.ts`.
* `public/_redirects`: old WordPress URLs to new pages.
* `scripts/make-qr.mjs`: print QR codes (`npm run qr -- <folder>`).
* `assets/`: original images. Only the optimized copies in `public/opt/` ship.

## Rules for content

No prices, invoices, contract text, warranty, financing, "Hablamos Español", "Family owned", loaners, pickup and delivery, or ranking promises until Edwin confirms each in writing. Reviews are quoted, never written. No star rating markup.
