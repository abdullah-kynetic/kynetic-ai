# BUILD-NOTES: T7-A custom domains (SPEC-7-05)

Date: 2026-12-17. Branch `claude/project-thread-6qnts1`. Portal side only. Nothing here touched Caddy, DNS, the firewall, secrets, `.env` or production. `CUSTOM_DOMAINS_ENABLED` stays `false`, `PROVIDER_MODE=stub`, `OUTBOUND_ENABLED=false`.

## What was built

- Migration `1381_tenant_hosts_phase7.sql`: `redirect_to_canonical`, `activated_at`, `status_changed_at` on `tenant_hosts`; `resolve_host` now also returns the tenant slug and the redirect setting; new system-only `host_checks_due()` for the sweep; new module key `custom_domains`.
- `src/server/hosts/providers.ts`: DNS resolver and TLS probe behind an interface. Stub mode (and any time the flag is off) uses an in-memory stub. Live mode uses 1.1.1.1 and 8.8.8.8 and a TLS handshake on port 443 to our own public address only; private addresses are refused.
- `src/server/hosts/verify.ts`: the DNS check (TXT token, CNAME or our own A/AAAA, private address refusal, CAA check for Let's Encrypt), the certificate probe, and three jobs: `hosts.verify`, `hosts.probe` (up to 10 tries, 2 minutes apart), `hosts.sweep` (every 5 minutes; waiting hosts every 5 minutes for 72 hours then daily until day 17, live hosts daily). All three do nothing while the flag is off. Each status change writes an audit row, an event and an in-app notice (no email).
- `src/server/hosts/routing.ts` and `src/proxy.ts`: with the flag on, a request whose host is not the portal only reaches that tenant's `/book/<slug>`, `/f/<slug>/...`, `/p/<slug>/...` and the booking API; `/` opens the booking page. Everything else is the same plain 404. Cookies are stripped, no cookie is set, and the origin check uses the custom host. A non-primary host with redirect on answers 308 to the primary host.
- Ask endpoint: 60 asks a minute per source, then 429.
- Settings > Domains (`/dashboard/settings/domains`), shown as a tab when the `custom_domains` module is on and the flag is on. Kynetic staff (View as client, not read-only) add, make primary, redirect and remove (typed confirmation). The owner sees every state and can press Check now. All section 10 states are there, including the flag-off and module-off states.
- Tests: SPEC-7-05-A1 to A15 (`tests/integration/hosts-routing.test.ts`, `tests/integration/hosts-verify.test.ts`, `tests/unit/hosts-validate.test.ts`).

## Steps for Abdullah (each needs your named yes; none were done)

1. **Edge choice is option A (OQ-7-01, answered 2026-12-15).** Today port 443 is open only to Cloudflare ranges, so a client domain can't reach the server. Option A needs one of: a second public IPv4 on the VPS used only for client hostnames, with 443 open to everyone on that address; or 443 open to everyone on the current address. I suggest the second address, so the portal stays behind Cloudflare.
2. **DNS (OQ-7-03).** Add `hosts.kyneticai.com` as an A record (DNS only, not proxied through Cloudflare) to the client-host address. Tell me whether the VPS has IPv6; if so add the AAAA too.
3. **Caddy change (proposal, staging first).** The live stack (`/opt/portal-new`) sits behind the host Caddy, which is outside this repo, and the app listens on `127.0.0.1:3021` (docs/runbooks/README.md). In that Caddy config add to the global block:
   ```
   on_demand_tls {
     ask http://127.0.0.1:3021/api/internal/hosts/allow?secret={$HOST_ASK_SECRET}
   }
   ```
   (For the Docker edge in `crm/deploy/prod/Caddyfile` the ask URL is `http://app:3000/...` and the upstream is `app:3000`.)
   and a second site block bound to the client-host address:
   ```
   https:// {
     bind <client-host address>
     tls {
       on_demand
     }
     encode zstd gzip
     reverse_proxy 127.0.0.1:3021
   }
   ```
   The ask call goes straight to the app, so it carries no `X-Forwarded-For` and passes the internal-network check.
4. **Secrets and env** (`runtime.env`, yours to set): `HOST_ASK_SECRET` (random, 32 characters or more, also given to Caddy), `CUSTOM_DOMAIN_TARGET=hosts.kyneticai.com`, `CUSTOM_DOMAIN_PUBLIC_IPS=<client-host address>[,<IPv6>]`. The certificate probe needs `CUSTOM_DOMAIN_PUBLIC_IPS`; without it every host ends in "Needs attention".
5. **Turning it on.** Real DNS lookups and TLS probes run only when `PROVIDER_MODE=live` and `CUSTOM_DOMAINS_ENABLED=true`; otherwise the stub answers. Because `PROVIDER_MODE` also controls real sends, this needs your decision (open question 1). Order: staging manual test M1 with a Kynetic-owned name, then the flag on production, then the `custom_domains` module for one tenant (Kynetic itself), then the first client.

Runbook: `docs/runbooks/custom-domains.md`.

## Departures from the spec (also in docs/decisions.md)

1. The ask answer is never cached (spec said 30 seconds), so a removed host is refused on the very next ask (SPEC-2-10-A5 and SPEC-7-05-A10).
2. Error codes use the portal's closed error list: `HOST_IN_USE`, `HOST_LIMIT`, `HOST_NOT_ACTIVE` are `CONFLICT` with reasons `in_use`, `limit`, `not_active`; `HOST_INVALID` and `HOST_RESERVED` are `VALIDATION_FAILED` with the reason on `hostname`.
3. The custom-host allow-list leaves out token pages (`/r`, `/q`, `/i`, `/u`, `/b`, `/s`). A token page is not tied to a tenant slug in its path, so on a custom host it could show another client's page. They stay on the portal address.
4. Notices are written on the status change itself (the state machine makes them happen once), in-app only. No subscriber with its own key.
5. The module check sits in the screen's server actions, not the service, so the existing SPEC-2-10 tests keep working without the module.
6. The public suffix check uses a built-in list of common suffixes (co.uk, com.au, github.io and similar). A full public suffix list needs a new package; I did not add one.
7. The `hosts.verify` "every 5 minutes for 72 hours, then daily" rule is one sweep job, not each job rescheduling itself.
8. `ACME_RATE_LIMITED` can't be told apart from other failures by a handshake, so it is never shown.
9. Kill switch: with the flag off, `resolveHost` returns nothing, the ask answers 404, the jobs do nothing, and the proxy does no custom-host routing (requests on other names are handled as before).

## Open questions for Abdullah

1. Live DNS and TLS checks follow `PROVIDER_MODE=live`. Do you want a separate switch for this module so DNS checks can run while real sends stay off?
2. OQ-7-03: does the VPS have an IPv6 address?
3. OQ-7-04 (default used): staff add domains; owners only view and press Check now. OK?
4. OQ-7-05 (default used): 3 domains per client. OK?
5. The admin Domains tab (all hosts, cert failure alert to staff) is SPEC-7-08 work for T7-B. The `host_cert_failed` and `ask_flood` monitoring rules are not added yet.
6. OK to add a public suffix list package later (for example `tldts`)?
