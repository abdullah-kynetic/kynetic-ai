# Demo portal

Sales demo portal. Kynetic runs two portals: the product portal (`crm/`) and this one. It is a static, no-backend app: one JSON file per prospect, a set of sample-data demo modules, and the prospect's brand swapped in through custom values. The look follows the Twenty-style design system from draft PR #453 (`docs/design/DESIGN-SYSTEM.md`), rebuilt in plain CSS.

Schema source: `kynetic-brain` `Strategy/gtm-v2-and-free-stack.md` section 2 (branch `strategy/nick-playbook-rebuild`). Code: `src/schema.ts`.

## Routes

- `/d/<slug>`: the prospect's demo. `?show=a,b,c` overrides the modules list (`all` = every core module). `?loom=1` = Loom mode (big clean screens, arrow keys or Back/Next). `#<module>` opens a screen.
- `/site/<slug>`: the prospect-branded public site (room-remodel preview, missed-lead calculator, competitor ad panel). Same JSON.
- `/builder`: internal, not linked. Tick systems, paste or upload JSON, copy links. Portable links carry the JSON in `?data=` so a prospect works before its file is committed.

Module ids: `speed_to_lead`, `quote_follow_up`, `reactivation`, `review_requests`, `referral_requests`, `instant_quote`, `room_remodel_preview`, `competitor_ads`, `managed_ai_team`, `morning_dashboard`, and the add-on `full_seo` (never part of `all`).

## Real prospects stay private

This repo is public. Real prospect files (real business names, owners, phones, photos) never go here. Put them in `demo-portal/prospects-private/` (gitignored, never bundled into the build) or keep them in the private `kynetic-brain` repo, then load them through `/builder` (paste or upload) and open the portable link, which carries the JSON in the URL on your own machine. `npm test` validates and renders every file in `prospects-private/` if any are present. The real sample prospect, "sample permissionless project #0" (a McKinney, TX remodeler; PageSpeed mobile 48/100, LCP 5.5 s, the saved sample numbers) lives in `kynetic-brain` under `Marketing/Challenge/Sample-Project-00/custom-values.json` and was verified with this app: zero schema issues, every module renders, the overview shows the measured speed and the not-confirmed estimate line. Its screenshots are in the same private repo.

The two bundled samples are fake businesses on purpose (555 numbers, made-up names) so the public preview carries no real data.

## Add a prospect

Copy `src/prospects/sample-kitchen-bath-plano.json`, change every value, set `meta.is_sample` to false only for a real prospect with checked data. Missing values fall back to neutral constants, never to another prospect. The builder lists every fallback it applied.

## Rules built in

No sending of any kind: no network calls in the source (a test scans for them), forms are stubs, `PROVIDER_MODE=stub` and `OUTBOUND_ENABLED=false` are untouched because this app has no backend. Every dollar figure carries an "est." marker and the estimate label. Pages send `noindex` and `robots.txt` disallows all. Uploaded room photos never leave the browser. No image model is used: the room preview is a curated before/after illustration set; an uploaded photo only gets a color tint.

## Commands

```
npm install
npm test          # vitest: schema, fallbacks, module selection, branding, rendering
npm run lint      # oxlint, warnings are errors
npm run build     # typecheck + vite build to dist/
npm run check     # typecheck + lint + tests + build
npx wrangler@3 pages deploy dist --project-name kynetic-demo-portal-preview --branch preview
```

Deploys only to the free Cloudflare Pages preview project. Never to portal prod, never DNS.

## Still open

- Preview links were not opened from the build container (it cannot reach pages.dev). Open them once in a browser.
- The room preview is a curated illustration set. A real photo-to-render preview needs an image model, which was not available free.
- No dollar gap estimate exists for the real sample (no sourced benchmark), so the demo shows "not confirmed" instead of a figure.
- Competitor ad data, owner contact details and the voice-demo test line are per prospect and stay empty until filled and source-checked.
- Look is the #453 Twenty-style system rebuilt in plain CSS, not the crm Tailwind build. If #453 changes, `src/styles.css` needs the same update.
