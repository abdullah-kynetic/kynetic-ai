import { Button, JsonLd, head, wrap } from "./ui";
import { Img } from "./Img";
import { dict } from "@/lib/dict";
import { href, SERVICE_IDS, type Lang, type PageKey } from "@/lib/routes";
import { breadcrumbLd, faqLd } from "@/lib/schema";
import { site } from "@/lib/site";
import { reviewById } from "@/lib/content/reviews";
import type { QA, Section } from "@/lib/content/en";

export function Breadcrumbs({ lang, trail }: { lang: Lang; trail: { name: string; key: PageKey }[] }) {
  const u = dict(lang).ui;
  const items = [{ name: u.breadcrumbHome, path: href("home", lang) }, ...trail.map((t) => ({ name: t.name, path: href(t.key, lang) }))];
  return (
    <>
      <JsonLd data={breadcrumbLd(items)} />
      <nav aria-label="Breadcrumb" className={`${wrap} pt-6 text-[14px] text-muted`}>
        <ol className="flex flex-wrap gap-x-2">
          {items.map((it, i) => (
            <li key={it.path} className="flex gap-2">
              {i < items.length - 1 ? <><a href={it.path} className="underline underline-offset-4 hover:text-black">{it.name}</a><span aria-hidden>/</span></> : <span aria-current="page" className="text-black">{it.name}</span>}
            </li>
          ))}
        </ol>
      </nav>
    </>
  );
}

export function PageHead({ h1, intro, children, bare = false }: { h1: string; intro?: string | string[]; children?: React.ReactNode; bare?: boolean }) {
  const paras = intro ? (Array.isArray(intro) ? intro : [intro]) : [];
  return (
    <div className={bare ? "" : `${wrap} pt-8`}>
      <h1 className={`${head} max-w-[980px] text-[38px] font-medium leading-[1.08] tracking-[-0.04em] sm:text-[56px] lg:text-[64px]`}>{h1}</h1>
      {paras.map((p, i) => <p key={i} className="mt-5 max-w-[760px] text-[18px] leading-[1.6] tracking-[-0.01em] text-black/75">{p}</p>)}
      {children}
    </div>
  );
}

export function CallButtons({ lang, className = "" }: { lang: Lang; className?: string }) {
  const u = dict(lang).ui;
  return (
    <div className={`flex flex-wrap gap-3 ${className}`}>
      <Button href={href("estimate", lang)}>{u.getMine}</Button>
      <Button href={`tel:${site.tel}`} variant="dark">{u.call} {site.phone}</Button>
      <Button href={`sms:${site.tel}`} variant="outline">{u.text}</Button>
    </div>
  );
}

export function Prose({ sections }: { sections: Section[] }) {
  return (
    <div className="space-y-12">
      {sections.map((s) => (
        <section key={s.h2}>
          <h2 className={`${head} text-[28px] font-medium leading-[1.2] tracking-[-0.03em] sm:text-[34px]`}>{s.h2}</h2>
          {s.paras?.map((p, i) => <p key={i} className="mt-4 text-[17px] leading-[1.7] text-black/75">{p}</p>)}
          {s.list && (
            <ol className="mt-5 space-y-3">
              {s.list.map((li, i) => (
                <li key={i} className="flex gap-4 text-[17px] leading-[1.6] text-black/80">
                  <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full bg-sun font-[family-name:var(--font-mono)] text-[13px]" aria-hidden>{String(i + 1).padStart(2, "0")}</span>
                  <span>{li}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
      ))}
    </div>
  );
}

// FAQs are plain details/summary, so every answer is in the page HTML for search engines and AI crawlers.
export function Faq({ lang, faqs, heading }: { lang: Lang; faqs: QA[]; heading?: string }) {
  const u = dict(lang).ui;
  return (
    <section className={`${wrap} pt-[90px]`} aria-labelledby="faq">
      <JsonLd data={faqLd(faqs)} />
      <h2 id="faq" className="h2">{heading ?? u.faqHead}</h2>
      <div className="mt-8 divide-y divide-line rounded-[24px] bg-white px-6 sm:px-8">
        {faqs.map((f, i) => (
          <details key={f.q} className="group py-5" open={i === 0}>
            <summary className={`${head} flex cursor-pointer list-none items-start justify-between gap-6 text-[19px] font-medium tracking-[-0.02em] sm:text-[21px]`}>
              {f.q}<span className="mt-1 text-[22px] leading-none transition-transform group-open:rotate-45" aria-hidden>+</span>
            </summary>
            <p className="mt-3 max-w-[820px] text-[16px] leading-[1.65] text-black/70">{f.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

export function ReviewCard({ lang, id }: { lang: Lang; id: string }) {
  const u = dict(lang).ui, r = reviewById(id);
  return (
    <figure className="flex h-full flex-col justify-between rounded-[24px] bg-white p-7">
      <div>
        <p className="text-[18px] tracking-[.12em] text-[#e0a800]" aria-label="5/5">★★★★★</p>
        <p className="eyebrow mt-3">{r.topic[lang]}</p>
        <blockquote lang="en" className="mt-3 text-[16px] leading-[1.6] text-black/80">&ldquo;{r.text}&rdquo;</blockquote>
      </div>
      <figcaption className="mt-6 text-[14px] text-muted">
        <span className="font-medium text-black">{r.name}</span> · {u.googleReview} · <time dateTime={r.dateIso}>{r.date}</time>
        {u.reviewNote && <span className="block">{u.reviewNote}</span>}
      </figcaption>
    </figure>
  );
}

export function Reviews({ lang, ids, heading }: { lang: Lang; ids: string[]; heading?: string }) {
  const u = dict(lang).ui;
  return (
    <section className={`${wrap} pt-[90px]`}>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div><h2 className="h2">{heading ?? u.relatedReviews}</h2><p className="mt-3 text-[16px] text-muted">{u.ratingLine}</p></div>
        <Button href={site.mapsUrl} variant="outline" target="_blank" rel="noopener">{u.readAll}</Button>
      </div>
      <div className="mt-8 grid gap-5 md:grid-cols-2 lg:grid-cols-3">{ids.map((id) => <ReviewCard key={id} lang={lang} id={id} />)}</div>
    </section>
  );
}

export function ServiceCards({ lang, exclude, withInsurance = true }: { lang: Lang; exclude?: string; withInsurance?: boolean }) {
  const d = dict(lang);
  const cards = SERVICE_IDS.filter((id) => id !== exclude).map((id) => ({ key: `service:${id}` as PageKey, name: d.services[id].name, body: d.services[id].card, image: d.services[id].image, alt: d.services[id].imageAlt }));
  if (withInsurance) cards.push({ key: "insurance", name: d.ui.nav.insurance, body: d.servicesHub.insuranceCard, image: "about1", alt: "" });
  return (
    <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
      {cards.map((c, i) => (
        <a key={c.key} href={href(c.key, lang)} className="group rounded-[24px] bg-white p-[6px] pb-[22px] transition-transform duration-300 hover:-translate-y-1">
          <div className="relative aspect-[311/220] overflow-hidden rounded-[18px]">
            <Img name={c.image} alt={c.alt} sizes="(min-width:1024px) 440px, (min-width:640px) 50vw, 100vw" className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-105" />
            <div className="absolute bottom-3 left-3 grid h-[52px] w-[52px] place-items-center rounded-[12px] bg-black/45 font-[family-name:var(--font-mono)] text-[14px] text-white backdrop-blur-md">{String(i + 1).padStart(2, "0")}</div>
          </div>
          <div className="px-5 pt-5">
            <h3 className={`${head} text-[22px] font-medium tracking-[-0.03em]`}>{c.name}</h3>
            <p className="body mt-2 !text-[15px]">{c.body}</p>
            <span className="mt-4 inline-block text-[15px] font-medium underline underline-offset-4">{d.ui.learnMore} →</span>
          </div>
        </a>
      ))}
    </div>
  );
}

export function Cta({ lang }: { lang: Lang }) {
  const u = dict(lang).ui;
  return (
    <section className={`${wrap} pt-[100px]`}>
      <div className="rounded-[32px] bg-dark px-7 py-12 text-white sm:px-12 sm:py-16">
        <h2 className={`${head} max-w-[720px] text-[36px] font-medium leading-[1.1] tracking-[-0.04em] sm:text-[52px]`}>{u.ctaHead}</h2>
        <p className="mt-4 max-w-[560px] text-[17px] text-white/75">{u.ctaBody}</p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Button href={href("estimate", lang)}>{u.getMine}</Button>
          <Button href={`tel:${site.tel}`} variant="glass">{u.call} {site.phone}</Button>
          <Button href={`sms:${site.tel}`} variant="glass">{u.text}</Button>
        </div>
      </div>
    </section>
  );
}
