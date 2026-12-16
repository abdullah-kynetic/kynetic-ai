# Phase 7 open questions

Written by thread S7, 2026-12-16. None of these has been answered by Abdullah. Each says whether it blocks approval of its spec. Recommendations are mine. Add answers to `DECISIONS-NEEDED.md` (this thread does not edit that file).

| Id | Spec | Blocks approval | Question | My recommendation and why |
|---|---|---|---|---|
| OQ-7-01 | 7-05 | **Yes** | DN-10 chose Caddy on-demand TLS. The live edge puts Cloudflare in front, and port 443 is open only to Cloudflare ranges. A client domain pointed at our server would be blocked by that firewall rule, and Cloudflare's own certificate would not cover a client domain. Which way do we go? (A) open 443 to the world for a second Caddy site block or a second public IP used only for client hostnames; (B) Cloudflare for SaaS custom hostnames (DN-10 option B), which keeps Cloudflare in front. | Decide before the build, because it changes the firewall (A) or adds a Cloudflare product and possible cost (B). I lean A for 1 to 5 client domains because it matches your DN-10 answer and costs nothing, but A weakens "nothing exposed except through Cloudflare" in ARCHITECTURE.md for that one block. I did not check Cloudflare for SaaS pricing or free-tier limits; that needs a lookup at decision time. Either way the Caddy, firewall and DNS change is your named yes. |
| OQ-7-02 | 7-05 | **Yes** | T2-A (Phase 2) builds the first hostname mapping table and ask endpoint. Which names does it use? SPEC-7-05 assumes `tenant_hosts` and `resolve_host`/`host_allowed`. | The Phase 2 spec thread should adopt these names, or this spec is edited to match theirs. Coordinator to confirm with S2. |
| OQ-7-03 | 7-05 | **Yes** | What is the target name and address clients point to? Proposed `hosts.kyneticai.com` (CNAME) plus the server's public address for apex records. This is a DNS change (yours to approve). Does the VPS have an IPv6 address? [unknown] | Use one stable target name so a server move never needs clients to change DNS. |
| OQ-7-04 | 7-05 | No | Can a client add their own domain, or only staff on their behalf? | Staff only in v1. Fits DN-25 (consulting service, not self-serve) and keeps the abuse surface small. |
| OQ-7-05 | 7-05 | No | Hosts allowed per client. Proposed 3. | 3 is enough for booking, forms and a redirect. |
| OQ-7-06 | 7-05 | No | Should MCP get tools to add or list hosts? | No in v1. Domain changes are rare and touch DNS. |
| OQ-7-07 | 7-05 | No | If Let's Encrypt rate limits become a problem, do we add a second certificate authority (Caddy supports this)? Limits must be re-checked at build time [K]. | Not needed at your expected volume (a few clients). Revisit only if failures appear. |
| OQ-7-08 | 7-08 | **Yes** | Call recordings and transcripts are not in the offboarding export zip [code: offboarding runbook]. On tenant deletion they would be deleted with everything else. Do we (a) export them too before any deletion, (b) require the client to confirm in writing that they do not need them, or (c) keep them for a fixed period after deletion? | (b) plus a note on the delete dialog, pending counsel (DN-09, KI-002). I would not choose (c) without counsel. |
| OQ-7-09 | 7-08 | No | Expose read-only platform tools over MCP (`get_platform_storage`)? No delete tool ever. | Read only, yes. |
| OQ-7-10 | 7-08 | **Yes** | The retention purge has a known gap: legal-hold skip is a follow-up. This spec adds `tenants.legal_hold_at` and refuses deletion when set. Do you agree to add that column now? | Yes; it is one nullable column and makes deletion safer. |
| OQ-7-11 | 7-10 | No | Cache the per-client cost report nightly, or compute on read? | Compute on read until it is slow. |
| OQ-7-12 | 7-10 | No | The protocol says every table has `tenant_id`. `scale_test_runs` is platform data with none. OK to make an explicit, documented exception (like other platform tables)? | Yes. Which existing platform tables follow this pattern should be checked at build. |
| OQ-7-13 | 7-10 | **Yes** (for the trigger memo) | How much downtime and how much lost data would you accept once real client data is on the portal? (This turns "managed Postgres when needed" into testable numbers.) | A plain-words answer is enough, for example "a few hours of downtime, at most one day of data". I did not guess numbers. |

## Not questions, but noted

- Pricing is not set (DN-19, DN-11 parked). The cost report states costs only.
- The size report asked for in `DECISIONS-NEEDED.md` ("DB size per client, read-only query, offered 2026-12-08, not run") is designed in SPEC-7-08 as a nightly job on staging first. Running any query on the live VPS still needs your yes; this thread ran none.
- I did not look up current Let's Encrypt limits, Cloudflare for SaaS terms, or Caddy's behavior on renewal versus the `ask` endpoint. The specs tag these [K] and the build thread must verify them before building.
