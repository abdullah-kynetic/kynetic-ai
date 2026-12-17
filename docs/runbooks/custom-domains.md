# Custom domains (SPEC-7-05)

Owner: Abdullah. Built in T7-A (2026-12-17). The feature is off (`CUSTOM_DOMAINS_ENABLED=false`) until the Caddy, firewall and DNS steps in `docs/saas/specs/phase-7/BUILD-NOTES-T7-A.md` are approved and done.

## What a client sees

Settings > Domains. Kynetic staff add a name (View as client, not read-only). The screen shows two records to create at the client's domain provider:

- `CNAME <name> -> hosts.kyneticai.com` (an apex name like `shop.com` gets A/AAAA records to our addresses instead)
- `TXT _kynetic-verify.<name> -> <token>`

Statuses: Waiting for DNS, Getting your security certificate, Live, Needs attention, DNS changed.

## How it moves

1. Add: row `pending_dns`, job `hosts.verify` in 60 seconds.
2. DNS check passes: `dns_verified`, job `hosts.probe`.
3. Probe: `cert_pending`, TLS handshake to our own address with the client name. Caddy asks `/api/internal/hosts/allow`, gets 200, issues the certificate. Good certificate: `active`.
4. 10 failed probes (2 minutes apart): `cert_failed`.
5. The sweep (every 5 minutes) re-checks waiting hosts for 72 hours, then daily until day 17, and live hosts daily. A live host whose records stop pointing here becomes `dns_lost`; its pages keep working on the portal address.

## Common fixes

| Reason on screen | Fix |
| --- | --- |
| We cannot see your records yet | Records missing or not spread yet. Wait, then Check now. |
| The ownership record is wrong | TXT value differs. Copy it again from the screen. |
| Your domain points somewhere else | CNAME points elsewhere, or a proxy (for example the client's own Cloudflare orange cloud) is in front. Set it to DNS only. |
| Your domain points to a private address | The name answers with a 10.x, 192.168.x or similar address. Fix the record. |
| CAA record blocks our certificate provider | Add `CAA 0 issue "letsencrypt.org"` at the client's domain. |
| We could not reach your domain over HTTPS | Check Caddy logs for the name, check `CUSTOM_DOMAIN_PUBLIC_IPS`, then Check now. |

Check now is limited to 6 per hour per domain. Adding is limited to 10 per hour per client. A client can have 3 domains.

## Turning it off

Set `CUSTOM_DOMAINS_ENABLED=false` and restart the app. The ask endpoint answers 404 at once, so Caddy issues no new certificates; custom-host requests are no longer routed to client pages; the jobs stop working. Rows are kept.

## Removing one domain

Settings > Domains > Remove, type the name. The page stops on the next request and the ask answers 404. Tell the client to delete their DNS records too.

## Checks

- `select hostname, status, last_error_code, status_changed_at from tenant_hosts where status <> 'removed' order by status;`
- Ask by hand on the server: `curl -s -o /dev/null -w '%{http_code}' 'http://127.0.0.1:3021/api/internal/hosts/allow?domain=<name>&secret=…'` (never paste the secret into a ticket or chat).
