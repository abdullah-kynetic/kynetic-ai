# Local rank grid and GBP checklist

What it is: a per-client feature on the SEO page of the client portal. It shows how a business ranks in
Google Maps from many spots around it (a heatmap), and it holds a Google Business Profile (GBP) audit
checklist. It builds on the existing SEO module (`crm/src/server/seo`, spec
`docs/saas/specs/seo/SPEC-SEO-full-seo.md`) and uses the same `seo` module switch, the same forced
row-level security, and the same permission rule: a Kynetic admin writes, the client reads.

It is off by default. Nothing is sent to anyone and no outside service is called unless the paid path is
deliberately switched on (see "Paid path").

## What a client sees

On the SEO page, under the existing cards, when `RANK_GRID_ENABLED=true` and the client has the `seo` module:

- **Local rank grid.** One coloured cell per search spot with the rank written in it, a colour key (top 3,
  4 to 10, 11 and below, not found, not checked), the average rank, the share of spots in the top 3 and the
  top 10, how many spots the business was found at, and a picker for earlier runs. A "Show every spot as a list"
  table repeats the numbers for people who cannot see colour. It reads on a phone (one column, the map scales).
- **Sample data is labelled.** A sample run carries a dashed banner ("Sample data. These ranks are made up..."),
  the words SAMPLE DATA inside the map, "Sample data" in the run picker, and the map's accessible name starts
  with "Sample data." The screen never turns a rank into revenue, leads or call numbers.
- **Google Business Profile checklist.** Seven items, each with a status (To do, Doing, Done, Not applicable),
  a note, and who checked it and when.

The client's SEO page is read only. A Kynetic admin works from **Admin > Clients > (client) > Rank grid and GBP** (`/admin/clients/<id>/rank-grid`), which shows the same map plus forms to add a run (sample or import), set the paid budget, and change checklist items. Admin writes go there because view-as is read only by design.

## Rank grid layout

`crm/src/server/rank-grid/grid.ts`. Our own TypeScript. It follows the idea in
[legends-geogrid](https://github.com/avalonreset/legends-geogrid) (MIT licence): a radial hexagonal lattice
instead of a square grid, so no point sits in a far corner and every inner point has six equal-distance
neighbours. No code was copied from that project, so no licence text is carried in this repo.

- Hex (default): centre plus rings of 6, 12, 18 and so on. Sizes 7, 19, 37, 61 or 91 points. Radius is the
  distance from the centre to the outer corner points. Spacing is radius divided by the number of rings.
- Square (option): odd-sided, with the business at the centre. 9, 25, 49 or 81 points. Radius is the distance
  from the centre to the middle of each edge.
- Radius: 0.25 to 50 miles. A run holds at most 200 points.

## Where the ranks come from

| Source | Cost | Default | What it does |
|---|---|---|---|
| Sample (stub) | free | on | Deterministic made-up ranks that get worse with distance. No network. Always labelled sample data. |
| Import | free | available | A person pastes or uploads a result file made elsewhere. This is the free path for real data. |
| Paid (DataForSEO) | paid per lookup | off | One Google Maps lookup per spot. Behind a flag and a per-client budget. |

Google Maps is never scraped.

### Free path: import

Upload or paste on the admin Rank grid page. Accepted:

- **CSV** with a header row. Columns: `lat` (or `latitude`), `lng` (or `lon`, `longitude`), `rank` (or `position`).
  Optional, read from the first data row: `keyword`, `business`, `center_lat`, `center_lng`, `depth`.
  A rank cell that is empty, `-`, `n/a`, `not found` or `20+` means not found in the checked depth. `?` or
  `incomplete` means the spot was not fully checked (it is left out of the averages and shares).
- **JSON**: `{ "keyword", "business", "depth", "center": {"lat","lng"}, "points": [{"lat","lng","rank"}] }`, or a bare list of points.
- **legends-geogrid export** (`geogrid-companion/v1` JSON). The reader was written from the project's public
  export code and README. It has not been checked against a real export file. If the file holds several search
  lanes, name the lane (the search text or its id); the first lane is used otherwise.

A file is rejected, with the row or point number, for: no points, more than 200 points, a bad or out-of-range
latitude or longitude, a rank that is not a whole number from 1 to 100, a rank deeper than the stated depth,
broken quotes or JSON, or a file over 1 MB. An imported run is stored with layout "imported" and a centre and
radius worked out from the points when the file does not give them. A file whose business name says "SAMPLE DATA", or that the admin ticks as sample data, is stored and labelled as sample data.

A worked sample is in `docs/rank-grid/samples/kangaroo-mckinney-SAMPLE-DATA.csv` (Kangaroo Contractors,
McKinney TX, 19-point hex grid, 3 mile radius). It is made-up stub data, labelled SAMPLE DATA in its business
column. The centre is the approximate McKinney city centre, not the shop's street address. For context only,
the saved Kynetic sample numbers for Kangaroo (Abdullah, Dec 25) are PageSpeed mobile 48 out of 100 and
largest content in 5.5 seconds; those numbers are not used by the grid.

### Paid path (off by default)

Needs all of these. Missing any one stops the run before anything is called:

1. `RANK_GRID_PAID_PROVIDER_ENABLED=true` (default false).
2. `PROVIDER_MODE=live`. In stub mode the paid provider cannot be built.
3. `RANK_GRID_DATAFORSEO_LOGIN` and `RANK_GRID_DATAFORSEO_PASSWORD` set in the server environment. No account
   exists and nothing in this repo signs up for one.
4. The client's own budget (admin Rank grid page, table `rank_grid_settings`): paid lookups allowed, most
   lookups per run, most lookups per month. All start at off and zero.

One lookup is made per spot, so a 19-point run needs 19. If the run needs more than the per-run limit, or
more than what is left of the month (counted from stored paid runs in the same calendar month), the run is
refused before the first call and nothing is stored. The lookups are reserved on the run row before any call so
two runs cannot share one budget. If the provider fails part-way, the run stops, keeps what was paid for, marks
the remaining spots "not checked", and says where it stopped in the run note.

Budgets count lookups, not dollars, because the real price per lookup has not been checked against an account.
legends-geogrid's own README quotes a much lower cost from DataForSEO's queued mode ($0.92 for 513 spots times 3
searches) than a live per-request lookup would cost; this feature uses the live endpoint shape, so expect a
higher price than that.

## GBP checklist

Seven items from the Sterling Sky checklist, created once per client by an admin ("Set up the checklist"):

1. The profile links to the most relevant service page for its top searches, not always the home page.
2. The services section is filled out with the main services, not stuffed.
3. The primary category is the right one.
4. Hours are accurate. List 24/7 only if someone answers after hours (for example the AI receptionist or an answering service).
5. New reviews come in steadily, not just a high total.
6. Every customer is asked for a review, with no gating.
7. Name, address and phone match the real business. No keywords added to the business name and no fake address (both break Google's rules).

Status is To do, Doing, Done or Not applicable. Any status other than To do records who set it (the person's
name as it was then) and when; setting it back to To do clears both. Every change is written to the audit log.

## How to turn it on and run it

1. Set `RANK_GRID_ENABLED=true` in the server environment (a live change that needs a named yes). It is
   registered in `crm/scripts/flag-registry.ts` and `docs/saas/FLAG-REGISTRY.md`.
2. Turn on the `seo` module for the client.
3. As a Kynetic admin, open the client in Admin and choose "Rank grid and GBP". Use "Make a sample run" or
   "Import". Use "Set up the checklist" for the GBP items.

Run the tests (from `crm/`):

```
bun run test -- tests/unit/rank-grid.test.ts          # layout, stub, import, paid gates, screens, safety scan
TEST_DATABASE_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres \
  bunx vitest run --config vitest.integration.config.ts tests/integration/rank-grid.test.ts
```

## Where the code is

| Part | File |
|---|---|
| Migration 1660 (4 tenant tables, forced RLS) | `crm/drizzle/1660_rank_grid.sql`, `crm/src/server/db/schema/rank-grid.ts` |
| Grid layout | `crm/src/server/rank-grid/grid.ts` |
| Import reader | `crm/src/server/rank-grid/import.ts` |
| Stats and colour bands | `crm/src/server/rank-grid/stats.ts` |
| Providers (stub, paid) | `crm/src/server/adapters/rank-grid/index.ts` |
| Runs, budget, checklist, reads | `crm/src/server/rank-grid/index.ts` |
| Screens | `crm/src/components/seo/`, client page `crm/src/app/dashboard/reputation/seo/`, admin page `crm/src/app/admin/clients/[tenantId]/rank-grid/` |

Tables: `rank_grid_settings`, `rank_grid_runs`, `rank_grid_points`, `gbp_checklist_items`. Rollback: drop them in
that order (see the header of the migration). No existing table was changed.

## Open items

- The DataForSEO request and response shape was written from the public API documentation, not run against the
  real service (no account exists). Verify it with one real lookup, with Abdullah's yes, before relying on it.
- The legends-geogrid export reader is unchecked against a real export file.
- Migration number 1660 was the next free one on 2026-12-25 (other open branches use up to 1650). Renumber if
  another branch lands first.
- The service API (`/api/service/seo`) and the MCP tools do not return rank grid data yet. The screen is the only reader.
- Matching a business in paid results uses the Google place id when given, else a name match. A name match can
  pick the wrong listing for a common name; supply the place id for real runs.
- Run history is capped at the 50 latest runs on screen. There is no run delete or edit. Comparing two runs side
  by side is done by switching the picker.
- Real client use needs Abdullah's yes: turning the flag on, any paid account, and the first real measured grid.
