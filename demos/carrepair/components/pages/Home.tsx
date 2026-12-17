import { BeforeAfter } from "../BeforeAfter";
import { Img } from "../Img";
import { Shell, Hours } from "../Shell";
import { CallButtons, Cta, Faq, Reviews, ServiceCards } from "../Blocks";
import { Button, JsonLd, head, wrap } from "../ui";
import { dict } from "@/lib/dict";
import { href, type Lang } from "@/lib/routes";
import { address1, address2, site } from "@/lib/site";
import { webPageLd } from "@/lib/schema";

export function HomePage({ lang }: { lang: Lang }) {
  const d = dict(lang), h = d.home, u = d.ui;
  const labels = { before: u.before, after: u.after, slider: u.slider, moreDamaged: u.moreDamaged, moreRepaired: u.moreRepaired, beforeAlt: u.beforeAlt, afterAlt: u.afterAlt };
  return (
    <Shell lang={lang} page="home">
      <JsonLd data={webPageLd("home", lang, h.title, h.description)} />
      <section className="px-3 pt-3 sm:px-[30px] sm:pt-4">
        <div className="mx-auto max-w-[1380px] overflow-hidden rounded-[28px] bg-dark lg:rounded-[40px]">
          <div className="lg:relative lg:h-[clamp(560px,calc(100svh-83px-40px),860px)]">
            <BeforeAfter before="tacomaBefore" after="tacomaAfter" labels={labels} priority sweep chipsBottom className="aspect-[4/3] w-full lg:absolute lg:inset-0 lg:aspect-auto">
              <div className="pointer-events-none absolute inset-x-0 top-0 hidden h-[65%] bg-gradient-to-b from-black/75 via-black/40 to-transparent lg:block" />
            </BeforeAfter>
            <div className="flex flex-col gap-6 px-6 pb-8 pt-6 text-white lg:pointer-events-none lg:absolute lg:left-10 lg:right-10 lg:top-10 lg:p-0 xl:left-12">
              <div>
                <p className="eyebrow !text-[13px] !tracking-[.06em] !text-white/90">{h.eyebrow}</p>
                <h1 className={`${head} mt-2 max-w-[760px] text-[34px] font-medium leading-[1.06] tracking-[-0.035em] sm:text-[52px] lg:text-[clamp(44px,4.4vw,68px)]`}>{h.h1}</h1>
                <p className="mt-4 max-w-[520px] text-[16px] leading-[1.5] text-white/90 lg:text-[18px]">{h.sub}</p>
              </div>
              <div className="flex flex-wrap gap-3 lg:pointer-events-auto" data-nodrag>
                <Button href={href("estimate", lang)} className="!min-h-[50px] !px-7 !text-[16px]">{u.getMine}</Button>
                <Button href={`tel:${site.tel}`} variant="glass" className="!min-h-[50px]">{u.call} {site.phone}</Button>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className={`${wrap} pt-10`} aria-label={u.ratingLine}>
        <dl className="grid grid-cols-3 gap-3 sm:gap-5">
          {h.stats.map((s) => (
            <div key={s.label} className="flex flex-col-reverse rounded-[20px] bg-white p-4 sm:p-6">
              <dt className="mt-2 text-[13px] text-muted sm:text-[15px]">{s.label}</dt>
              <dd className={`${head} text-[30px] font-medium leading-none tracking-[-0.04em] sm:text-[48px]`}>{s.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className={`${wrap} pt-[90px]`}>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h2 className="h2">{h.servicesHead}</h2>
          <Button href={href("services", lang)} variant="outline">{u.allServices}</Button>
        </div>
        <div className="mt-8"><ServiceCards lang={lang} /></div>
      </section>

      <section className={`${wrap} pt-[100px]`}>
        <div className="grid overflow-hidden rounded-[28px] bg-panel lg:grid-cols-[minmax(0,560px)_1fr]">
          <div className="relative min-h-[320px] lg:min-h-full">
            <Img name="about4" alt="" sizes="(min-width:1024px) 560px, 100vw" className="absolute inset-0 h-full w-full object-cover" />
          </div>
          <div className="p-7 sm:p-12">
            <h2 className="h2">{h.stepsHead}</h2>
            <ol className="relative mt-10 grid gap-7">
              {h.steps.map((s, i) => (
                <li key={s.title} className="flex gap-4">
                  <span className="grid h-[48px] w-[48px] shrink-0 place-items-center rounded-full bg-sun font-[family-name:var(--font-mono)] text-[14px]" aria-hidden>0{i + 1}</span>
                  <div><h3 className={`${head} text-[22px] font-medium tracking-[-0.03em]`}>{s.title}</h3><p className="body mt-1 !text-[15px]">{s.body}</p></div>
                </li>
              ))}
            </ol>
            <CallButtons lang={lang} className="mt-10" />
          </div>
        </div>
      </section>

      <section className={`${wrap} pt-[100px] text-center`}>
        <p className="eyebrow">{h.whyEyebrow}</p>
        <h2 className={`${head} mx-auto mt-4 max-w-[760px] text-[26px] font-medium leading-[1.4] tracking-[-0.035em] sm:text-[30px]`}>{h.whyHead}</h2>
        <div className="mx-auto mt-12 grid max-w-[1040px] gap-10 sm:grid-cols-3">
          {h.why.map((w) => (
            <div key={w.title}>
              <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-sun text-[20px]" aria-hidden>✓</div>
              <h3 className={`${head} mt-5 text-[20px] font-medium tracking-[-0.03em]`}>{w.title}</h3>
              <p className="body mx-auto mt-2 max-w-[300px] !text-[15px]">{w.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className={`${wrap} pt-[100px]`}>
        <h2 className="h2">{h.caseHead}</h2>
        <div className="mt-8 grid gap-5 rounded-[28px] bg-dark p-7 text-white sm:p-12 lg:grid-cols-[1fr_1.2fr]">
          <div>
            <h3 className={`${head} text-[32px] font-medium leading-[1.15] tracking-[-0.03em] sm:text-[42px]`}>{h.caseTitle}</h3>
            <p className="mt-1 text-[17px] text-white/70">{h.caseSub}</p>
          </div>
          <dl className="grid gap-5 sm:grid-cols-3">
            {h.caseLabels.map((l, i) => (
              <div key={l}><dt className="font-[family-name:var(--font-mono)] text-[12px] uppercase tracking-[.08em] text-white/50">{l}</dt><dd className="mt-2 text-[16px]">{h.caseRows[i]}</dd></div>
            ))}
          </dl>
        </div>
      </section>

      <Reviews lang={lang} ids={["doug", "tiffany", "saravia", "diane", "leslie", "bryson"]} heading={h.reviewsHead} />

      <section className={`${wrap} pt-[100px]`}>
        <div className="rounded-[28px] bg-sun p-7 sm:p-12">
          <h2 className={`${head} max-w-[760px] text-[32px] font-medium leading-[1.1] tracking-[-0.04em] sm:text-[46px]`}>{h.accidentHead}</h2>
          <ol className="mt-8 grid gap-3 sm:grid-cols-5">
            {h.accidentSteps.map((s, i) => (
              <li key={s} className="rounded-[18px] bg-white/70 p-4"><span className="font-[family-name:var(--font-mono)] text-[13px]" aria-hidden>0{i + 1}</span><p className="mt-2 text-[16px] font-medium">{s}</p></li>
            ))}
          </ol>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button href={`tel:${site.tel}`} variant="dark">{u.call} {site.phone}</Button>
            <Button href={href("insurance", lang)} variant="white">{h.accidentLink}</Button>
          </div>
        </div>
      </section>

      <section className={`${wrap} pt-[100px]`}>
        <div className="grid gap-8 lg:grid-cols-[1fr_1fr]">
          <figure className="rounded-[28px] bg-white p-8 sm:p-12">
            <p className="eyebrow">{h.ownerEyebrow}</p>
            <blockquote className={`${head} mt-5 text-[22px] font-medium leading-[1.45] tracking-[-0.02em] sm:text-[26px]`}>&ldquo;{h.ownerQuote}&rdquo;</blockquote>
            <figcaption className="mt-6 text-[16px]"><span className="font-medium">{h.ownerName}</span> · {h.ownerRole}</figcaption>
          </figure>
          <div className="rounded-[28px] bg-panel p-8 sm:p-12">
            <h2 className="h2 !text-[34px] sm:!text-[42px]">{h.pricingHead}</h2>
            <dl className="mt-8 divide-y divide-line">
              {h.pricing.map((p) => (
                <div key={p.name} className="py-4"><dt className={`${head} text-[20px] font-medium tracking-[-0.02em]`}>{p.name}</dt><dd className="mt-1 text-[16px] text-black/70">{p.desc}</dd></div>
              ))}
            </dl>
          </div>
        </div>
      </section>

      <section className={`${wrap} pt-[60px]`}>
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-[28px] border border-line p-8">
          <div><p className="eyebrow">{h.communityEyebrow}</p><p className={`${head} mt-2 text-[24px] font-medium tracking-[-0.03em]`}>{h.communityHead}</p></div>
          <address className="not-italic text-[16px] leading-[1.6] text-black/75">{site.name}<br />{address1}, {address2}<br /><Hours lang={lang} /></address>
        </div>
      </section>

      <Faq lang={lang} faqs={h.faqs} />
      <Cta lang={lang} />
    </Shell>
  );
}
