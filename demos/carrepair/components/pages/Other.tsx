import { BeforeAfter } from "../BeforeAfter";
import { EstimateForm } from "../EstimateForm";
import { MapEmbed } from "../MapEmbed";
import { Shell, Hours } from "../Shell";
import { Breadcrumbs, CallButtons, Cta, PageHead, Prose, ReviewCard, ServiceCards } from "../Blocks";
import { Button, JsonLd, head, wrap } from "../ui";
import { dict } from "@/lib/dict";
import { href, type Lang } from "@/lib/routes";
import { address1, address2, site } from "@/lib/site";
import { reviews } from "@/lib/content/reviews";
import { webPageLd } from "@/lib/schema";

export function EstimatePage({ lang }: { lang: Lang }) {
  const d = dict(lang), e = d.estimate;
  return (
    <Shell lang={lang} page="estimate">
      <JsonLd data={webPageLd("estimate", lang, e.title, e.description)} />
      <Breadcrumbs lang={lang} trail={[{ name: d.ui.freeEstimate, key: "estimate" }]} />
      <PageHead h1={e.h1} intro={e.intro} />
      <div className={`${wrap} grid gap-8 pt-10 lg:grid-cols-[minmax(0,1fr)_360px]`}>
        <EstimateForm f={e.form} lang={lang} phone={site.phone} tel={site.tel} />
        <aside className="space-y-5">
          <div className="rounded-[24px] bg-dark p-7 text-white">
            <h2 className={`${head} text-[24px] font-medium tracking-[-0.03em]`}>{e.side.head}</h2>
            <p className="mt-2 text-white/75">{e.side.body}</p>
            <div className="mt-5 flex flex-wrap gap-2">
              <Button href={`tel:${site.tel}`}>{d.ui.call} {site.phone}</Button>
              <Button href={`sms:${site.tel}`} variant="glass">{d.ui.text}</Button>
            </div>
            <p className="mt-5 text-[14px] text-white/60"><Hours lang={lang} /></p>
          </div>
          <div className="rounded-[24px] bg-white p-7">
            <h2 className={`${head} text-[22px] font-medium tracking-[-0.03em]`}>{e.side.whatNext}</h2>
            <ol className="mt-4 space-y-3 text-[15px] text-black/75">
              {e.side.next.map((n, i) => <li key={n} className="flex gap-3"><span className="font-[family-name:var(--font-mono)] text-[13px]">0{i + 1}</span>{n}</li>)}
            </ol>
          </div>
        </aside>
      </div>
    </Shell>
  );
}

export function ReviewsPage({ lang }: { lang: Lang }) {
  const d = dict(lang), r = d.reviewsPage;
  return (
    <Shell lang={lang} page="reviews">
      <JsonLd data={webPageLd("reviews", lang, r.title, r.description)} />
      <Breadcrumbs lang={lang} trail={[{ name: d.ui.nav.reviews, key: "reviews" }]} />
      <PageHead h1={r.h1} intro={r.intro}>
        <div className="mt-8 flex flex-wrap gap-3"><Button href={site.mapsUrl} target="_blank" rel="noopener">{d.ui.readAll}</Button><Button href={href("estimate", lang)} variant="outline">{d.ui.getEstimate}</Button></div>
      </PageHead>
      <section className={`${wrap} pt-12`}>
        <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">{reviews.map((x) => <ReviewCard key={x.id} lang={lang} id={x.id} />)}</div>
      </section>
      <section className={`${wrap} pt-[80px]`}>
        <h2 className="h2 !text-[34px]">{r.themesHead}</h2>
        <ul className="mt-6 flex flex-wrap gap-3">{r.themes.map((t) => <li key={t} className="rounded-full bg-white px-5 py-2.5 text-[15px]">{t}</li>)}</ul>
      </section>
      <Cta lang={lang} />
    </Shell>
  );
}

export function GalleryPage({ lang }: { lang: Lang }) {
  const d = dict(lang), g = d.gallery, u = d.ui;
  const labels = { before: u.before, after: u.after, slider: u.slider, moreDamaged: u.moreDamaged, moreRepaired: u.moreRepaired, beforeAlt: u.beforeAlt, afterAlt: u.afterAlt };
  return (
    <Shell lang={lang} page="gallery">
      <JsonLd data={webPageLd("gallery", lang, g.title, g.description)} />
      <Breadcrumbs lang={lang} trail={[{ name: u.nav.gallery, key: "gallery" }]} />
      <PageHead h1={g.h1} intro={g.intro} />
      <section className={`${wrap} pt-10`}>
        <figure>
          <BeforeAfter before="tacomaBefore" after="tacomaAfter" labels={labels} className="aspect-[4/3] w-full rounded-[28px]" />
          <figcaption className="mt-3 text-[16px] text-muted">{g.tacoma}</figcaption>
        </figure>
        <p className="mt-8 text-[16px]">{g.more} <a className="underline" href={site.facebook} target="_blank" rel="noopener">Facebook</a> · <a className="underline" href={site.instagram} target="_blank" rel="noopener">Instagram</a></p>
      </section>
      <Cta lang={lang} />
    </Shell>
  );
}

export function AboutPage({ lang }: { lang: Lang }) {
  const d = dict(lang), a = d.about;
  return (
    <Shell lang={lang} page="about">
      <JsonLd data={webPageLd("about", lang, a.title, a.description)} />
      <Breadcrumbs lang={lang} trail={[{ name: d.ui.nav.about, key: "about" }]} />
      <PageHead h1={a.h1} intro={a.paras} />
      <div className={wrap}><div className="mt-14 max-w-[880px]">
        <Prose sections={[{ h2: a.missionHead, paras: [a.mission] }, { h2: a.visitHead, paras: [a.visit] }, { h2: a.communityHead, paras: [a.community] }]} />
      </div></div>
      <section className={`${wrap} pt-[80px]`}>
        <figure className="max-w-[880px] rounded-[28px] bg-white p-8 sm:p-12">
          <p className="eyebrow">{d.home.ownerEyebrow}</p>
          <blockquote className={`${head} mt-5 text-[22px] font-medium leading-[1.45] tracking-[-0.02em]`}>&ldquo;{d.home.ownerQuote}&rdquo;</blockquote>
          <figcaption className="mt-6 text-[16px]"><span className="font-medium">{d.home.ownerName}</span> · {d.home.ownerRole}</figcaption>
        </figure>
      </section>
      <section className={`${wrap} pt-[80px]`}><h2 className="h2">{d.home.servicesHead}</h2><div className="mt-8"><ServiceCards lang={lang} /></div></section>
      <Cta lang={lang} />
    </Shell>
  );
}

export function ContactPage({ lang }: { lang: Lang }) {
  const d = dict(lang), c = d.contact, u = d.ui;
  const row = "border-t border-line py-5";
  return (
    <Shell lang={lang} page="contact">
      <JsonLd data={webPageLd("contact", lang, c.title, c.description)} />
      <Breadcrumbs lang={lang} trail={[{ name: u.nav.contact, key: "contact" }]} />
      <PageHead h1={c.h1} intro={c.intro} />
      <div className={`${wrap} grid gap-8 pt-10 lg:grid-cols-2`}>
        <div className="rounded-[24px] bg-white p-7 sm:p-10">
          <div className="py-5"><h2 className="eyebrow">{u.visit}</h2><address className="mt-2 text-[18px] not-italic leading-[1.6]">{site.name}<br />{address1}<br />{address2}</address>
            <Button href={site.directionsUrl} variant="outline" className="mt-4" target="_blank" rel="noopener">{u.directions}</Button></div>
          <div className={row}><h2 className="eyebrow">{u.callOrText}</h2><p className="mt-2 text-[18px]"><a className="underline underline-offset-4" href={`tel:${site.tel}`}>{site.phone}</a></p></div>
          <div className={row}><h2 className="eyebrow">{c.email}</h2><p className="mt-2 text-[18px]"><a className="underline underline-offset-4" href={`mailto:${site.email}`}>{site.email}</a></p></div>
          <div className={row}><h2 className="eyebrow">{u.hours}</h2><p className="mt-2 text-[18px]"><Hours lang={lang} /></p></div>
          <CallButtons lang={lang} className="mt-4" />
        </div>
        <MapEmbed src={site.mapEmbed} title={u.mapTitle} label={u.loadMap} note={u.mapNote} className="min-h-[420px]" />
      </div>
    </Shell>
  );
}

export function PrivacyPage({ lang }: { lang: Lang }) {
  const d = dict(lang), p = d.privacy;
  return (
    <Shell lang={lang} page="privacy">
      <Breadcrumbs lang={lang} trail={[{ name: d.ui.privacy, key: "privacy" }]} />
      <PageHead h1={p.h1} />
      <div className={wrap}><div className="mt-10 max-w-[760px]"><Prose sections={p.sections} /></div></div>
    </Shell>
  );
}

export function NotFoundBody({ lang }: { lang: Lang }) {
  const d = dict(lang);
  return (
    <>
      <PageHead h1={d.notFound.h1} intro={d.notFound.body}><CallButtons lang={lang} className="mt-8" /></PageHead>
      <section className={`${wrap} pt-12`}><ServiceCards lang={lang} /></section>
    </>
  );
}
