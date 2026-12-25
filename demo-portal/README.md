# Demo portal

Sales demo portal. Kynetic runs two portals: the product portal (`crm/`) and this one. It is a static, no-backend app: one JSON file per prospect, a set of sample-data demo modules, and the prospect's brand swapped in through custom values. The look follows the Twenty-style design system from draft PR #453 (`docs/design/DESIGN-SYSTEM.md`), rebuilt in plain CSS.

Schema source: `kynetic-brain` `Strategy/gtm-v2-and-free-stack.md` section 2 (branch `strategy/nick-playbook-rebuild`). Code: `src/schema.ts`.

## Routes

- `/d/<slug>`: the prospect's demo. `?show=a,b,c` overrides the modules list (`all` = every core module). `?loom=1` = Loom mode (big clean screens, arrow keys or Back/Next). `#<module>` opens a screen.
- `/site/<slug>`: the prospect-branded public site (room-remodel preview, missed-lead calculator, competitor ad panel). Same JSON.
- `/builder`: internal, not linked. Tick systems, paste or upload JSON, copy links. Portable links carry the JSON in `?data=` so a prospect works before its file is committed.

Module ids: `speed_to_lead`, `quote_follow_up`, `reactivation`, `review_requests`, `referral_requests`, `instant_quote`, `room_remodel_preview`, `competitor_ads`, `managed_ai_team`, `morning_dashboard`, and the add-on `full_seo` (never part of `all`).

## Add a prospect

Copy `src/prospects/sample-kitchen-bath-plano.json`, change every value, set `meta.is_sample` to false only for a real prospect with checked data. Missing values fall back to neutral constants, never to another prospect. The builder lists every fallback it applied.

## Rules built in

No sending of any kind: no network calls in the source (a test scans for them), forms are stubs, `PROVIDER_MODE=stub` and `OUTBOUND_ENABLED=false` are untouched because this app has no backend. Every dollar figure carries an "est." marker and the estimate label. Pages send `noindex` and `robots.txt` disallows all. Uploaded room photos never leave the browser. No image model is used: the room preview is a curated before/after illustration set; an uploaded photo only gets a color tint.

## Commands

```
npm install
npm test          # vitest: schema, fallbacks, module selection, branding, rendering
npm run build     # typecheck + vite build to dist/
npx wrangler@3 pages deploy dist --project-name kynetic-demo-portal-preview --branch preview
```

Deploys only to the free Cloudflare Pages preview project. Never to portal prod, never DNS.
