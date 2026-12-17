# Cutover plan: aaautobodytx.com

This is a plan only. Nothing here runs until Edwin says yes and Abdullah gives the go. Target: live within 24 hours of the yes.

## What exists today

* Domain registered at GoDaddy, expires Oct 23, 2027. Nameservers point to Bluehost.
* Bluehost hosts a WordPress site that tells search engines not to index it.
* Email for the shop is Gmail (aaautobody2018@gmail.com), so no MX records on the domain should matter, but check anyway.

## Before the call with Edwin

1. Preview deployed on Cloudflare Pages and checked on a phone and a laptop.
2. Form settings ready in Cloudflare (Resend key, Turnstile keys, R2 bucket with a 90 day delete rule). Test submission received.
3. Answers to the open questions folded into the content and rebuilt.

## On the call (logins happen live, never by email or text)

1. Edwin signs in to GoDaddy and Bluehost on his own screen. Note who owns each account.
2. Write down every existing DNS record, especially MX, TXT and any CNAME.
3. Back up WordPress: Bluehost backup plus a database export plus a download of `wp-content/uploads`. Save outside Bluehost.
4. Add Abdullah as a manager on the Google Business Profile.

## Switch (about 1 hour of work, then DNS time)

Recommended: move the nameservers to a free Cloudflare account in Edwin's name.

1. Add aaautobodytx.com to Cloudflare. Import and compare all DNS records with the list from step 2.
2. In Cloudflare Pages, attach `aaautobodytx.com` and `www.aaautobodytx.com` to the project. Redirect `www` to the bare domain.
3. Set `NEXT_PUBLIC_INDEXABLE=true` for production only, then rebuild and deploy.
4. At GoDaddy, change nameservers to the two Cloudflare ones.

Alternative if Edwin wants to keep Bluehost DNS: point the root A record and the `www` CNAME at Cloudflare Pages as its domain screen instructs.

## Right after it is live

1. Confirm HTTPS on both addresses and that old URLs redirect (`/about-us/`, `/contact-us/`).
2. Confirm the live pages say `index, follow` and that `https://aaautobodytx.com/robots.txt` lists the sitemap.
3. Confirm the `*.pages.dev` address still sends `X-Robots-Tag: noindex`.
4. Google Search Console: verify by DNS, submit `/sitemap.xml`, request indexing of the home page, `/es/`, and the five service pages.
5. Bing Webmaster Tools: import from Search Console, submit the sitemap.
6. Send one real test estimate with photos from a phone, in English and Spanish.
7. Update the Google profile website field to `https://aaautobodytx.com/?utm_source=google&utm_medium=organic&utm_campaign=gbp` and the appointment link to `/estimate/`.
8. Print QR codes only now, never before, because before the switch the address still serves the old site.

## Rollback

Keep Bluehost hosting paid for 30 days. To roll back, set the GoDaddy nameservers back to Bluehost. The old site returns once DNS updates, usually within an hour.

## Domain

Recommend Edwin keeps auto renew on in his own GoDaddy account. The domain stays his.
