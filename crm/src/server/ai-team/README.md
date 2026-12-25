# Managed AI Team client view

What it is: a client-facing page at `/dashboard/ai-team` ("Kynetic Remodel, by Kynetic AI") that shows
the AI employees working for a remodeling business, what they did this week, when each was last
upgraded, four outcome figures, and a weekly optimization log.

Status: draft, demo only. Every figure comes from `demo.ts` and is invented. Nothing is read from a live
client, and the page sends nothing and calls no provider.

## How to run it
1. Set `MANAGED_AI_TEAM_VIEW_ENABLED=true` in a local or staging env (default is `false`; off returns 404).
2. `bun run dev`, sign in as a client user, open `/dashboard/ai-team`.
3. Checks: `bun run typecheck`, `bun run lint`, `bun run test` (see `tests/unit/ai-team-view.test.ts`).

## How to read it
- `demo.ts`: the demo roster, outcomes and log, plus `revShareCents` (25% of attributed recovered revenue,
  the founder rev-share) and helpers.
- `../../app/dashboard/ai-team/page.tsx`: the page. It uses the shared stat tiles, status pill and card look.
- Names: "Speed to Lead" and "Missed Call Text Back" are separate employees (locked term).

## Still open
- Wire real per-client numbers (calls, texts, quotes, attributed revenue) and say how revenue is attributed.
- No nav entry yet; add one when the flag is turned on for a client.
- Rev-share wording is a draft and needs counsel review before any client sees a dollar figure.
- Catalog (#459) folds missed-call text-back into Speed to Lead; this view keeps them separate. Needs a ruling.
- Rebase on #453 for its CSS look scope.
