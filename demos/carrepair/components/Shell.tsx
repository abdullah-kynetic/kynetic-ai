import type { ReactNode } from "react";
import { Header } from "./Header";
import { MapEmbed } from "./MapEmbed";
import { Button, JsonLd, head } from "./ui";
import { dict } from "@/lib/dict";
import { href, other, SERVICE_IDS, type Lang, type PageKey } from "@/lib/routes";
import { address1, address2, flags, site } from "@/lib/site";
import { businessLd, websiteLd } from "@/lib/schema";

// Every page: skip link, header with the language switch, main content, footer with name, address, phone and hours,
// the phone call bar, and the business schema.
export function Shell({ lang, page, children }: { lang: Lang; page: PageKey; children: ReactNode }) {
  const d = dict(lang), u = d.ui;
  const navKeys: [PageKey, string][] = [
    ["services", u.nav.services], ["insurance", u.nav.insurance], ["reviews", u.nav.reviews],
    ["gallery", u.nav.gallery], ["about", u.nav.about], ["contact", u.nav.contact],
  ];
  const links = navKeys.map(([k, label]) => ({ label, href: href(k, lang), current: page === k || (k === "services" && page.startsWith("service:")) }));
  const alt = other(lang);
  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[60] focus:rounded-full focus:bg-black focus:px-4 focus:py-2 focus:text-white">{u.skip}</a>
      <JsonLd data={businessLd(lang)} />
      <JsonLd data={websiteLd(lang)} />
      <Header homeHref={href("home", lang)} links={links} tel={site.tel} phone={site.phone} callLabel={u.call} textLabel={u.text}
        menuLabel={u.menu} closeLabel={u.close} estimateHref={href("estimate", lang)} estimateLabel={u.freeEstimate}
        altHref={href(page, alt)} altLabel={u.switchLang} altAria={u.switchLangLabel} altLang={alt} siteName={site.name} navLabel={u.pages} />
      <main id="main">{children}</main>
      <Footer lang={lang} />
      <MobileBar lang={lang} />
    </>
  );
}

export function Hours({ lang }: { lang: Lang }) {
  const u = dict(lang).ui;
  return <>{u.hoursLine}{flags.saturdayByAppointment && <><br />{u.saturdayLine}</>}</>;
}

function Footer({ lang }: { lang: Lang }) {
  const d = dict(lang), u = d.ui;
  const col = "text-[15px] leading-[1.7] text-white/75";
  return (
    <footer className="mt-[100px] bg-footer pb-[96px] text-white md:pb-0">
      <div className="mx-auto grid max-w-[1440px] gap-10 px-5 py-14 sm:px-[30px] lg:grid-cols-[1.2fr_1fr_1fr_1.3fr]">
        <div>
          <p className={`${head} text-[26px] font-medium tracking-[-0.03em]`}>{site.name}</p>
          <p className="mt-3 max-w-[320px] text-[15px] text-white/70">{u.footBlurb}</p>
          <p className="mt-3 text-[15px] text-white/70">{u.areaLine}</p>
        </div>
        <div>
          <h2 className="eyebrow !text-white/50">{u.visit}</h2>
          <address className={`mt-3 not-italic ${col}`}>
            {site.name}<br />{address1}<br />{address2}<br />
            <a className="underline underline-offset-4" href={`tel:${site.tel}`}>{site.phone}</a><br />
            <a className="underline underline-offset-4" href={`mailto:${site.email}`}>{site.email}</a>
          </address>
          <h2 className="eyebrow mt-6 !text-white/50">{u.hours}</h2>
          <p className={`mt-3 ${col}`}><Hours lang={lang} /></p>
        </div>
        <div>
          <h2 className="eyebrow !text-white/50">{u.pages}</h2>
          <ul className={`mt-3 ${col}`}>
            {SERVICE_IDS.map((id) => <li key={id}><a className="hover:text-white" href={href(`service:${id}`, lang)}>{d.services[id].name}</a></li>)}
            <li><a className="hover:text-white" href={href("insurance", lang)}>{u.nav.insurance}</a></li>
            <li><a className="hover:text-white" href={href("estimate", lang)}>{u.freeEstimate}</a></li>
            <li><a className="hover:text-white" href={href("reviews", lang)}>{u.nav.reviews}</a></li>
            <li><a className="hover:text-white" href={href("about", lang)}>{u.nav.about}</a></li>
            <li><a className="hover:text-white" href={href("contact", lang)}>{u.nav.contact}</a></li>
          </ul>
          <h2 className="eyebrow mt-6 !text-white/50">{u.follow}</h2>
          <p className={`mt-3 ${col}`}>
            <a className="hover:text-white" href={site.facebook} rel="noopener" target="_blank">Facebook</a> · <a className="hover:text-white" href={site.instagram} rel="noopener" target="_blank">Instagram</a> · <a className="hover:text-white" href={site.mapsUrl} rel="noopener" target="_blank">Google</a>
          </p>
        </div>
        <div className="flex flex-col gap-3">
          <MapEmbed src={site.mapEmbed} title={u.mapTitle} label={u.loadMap} note={u.mapNote} className="h-[220px]" />
          <Button href={site.directionsUrl} variant="white" target="_blank" rel="noopener">{u.directions}</Button>
        </div>
      </div>
      <div className="mx-auto flex max-w-[1440px] flex-wrap justify-between gap-3 border-t border-white/10 px-5 py-6 text-[13px] text-white/50 sm:px-[30px]">
        <p>© {new Date().getFullYear()} {site.name}</p>
        <p><a className="hover:text-white" href={href("privacy", lang)}>{u.privacy}</a>{flags.showCredit && <> · {u.credit}</>}</p>
      </div>
    </footer>
  );
}

function MobileBar({ lang }: { lang: Lang }) {
  const u = dict(lang).ui;
  const b = "flex h-[48px] items-center justify-center rounded-full text-[15px] font-medium";
  return (
    <div className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-page/95 px-3 pt-2 backdrop-blur md:hidden" style={{ paddingBottom: "max(8px, env(safe-area-inset-bottom))" }}>
      <div className="grid grid-cols-[1fr_1fr_1.6fr] gap-2">
        <a href={`tel:${site.tel}`} className={`${b} border border-black/20 bg-white`}>{u.call}</a>
        <a href={`sms:${site.tel}`} className={`${b} border border-black/20 bg-white`}>{u.text}</a>
        <a href={href("estimate", lang)} className={`${b} bg-sun`}>{u.freeEstimate}</a>
      </div>
    </div>
  );
}
