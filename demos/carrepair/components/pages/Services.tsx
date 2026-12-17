import { Img } from "../Img";
import { Shell } from "../Shell";
import { Breadcrumbs, CallButtons, Cta, Faq, PageHead, Prose, Reviews, ServiceCards } from "../Blocks";
import { JsonLd, wrap } from "../ui";
import { dict } from "@/lib/dict";
import type { Lang, PageKey, ServiceId } from "@/lib/routes";
import { serviceLd, webPageLd } from "@/lib/schema";

export function ServicesHubPage({ lang }: { lang: Lang }) {
  const d = dict(lang), s = d.servicesHub;
  return (
    <Shell lang={lang} page="services">
      <JsonLd data={webPageLd("services", lang, s.title, s.description)} />
      <Breadcrumbs lang={lang} trail={[{ name: d.ui.nav.services, key: "services" }]} />
      <PageHead h1={s.h1} intro={s.intro}><CallButtons lang={lang} className="mt-8" /></PageHead>
      <section className={`${wrap} pt-14`}><ServiceCards lang={lang} /></section>
      <Reviews lang={lang} ids={["doug", "saravia", "diane"]} />
      <Cta lang={lang} />
    </Shell>
  );
}

export function ServicePage({ lang, id }: { lang: Lang; id: ServiceId }) {
  const d = dict(lang), s = d.services[id], key = `service:${id}` as PageKey;
  return (
    <Shell lang={lang} page={key}>
      <JsonLd data={webPageLd(key, lang, s.title, s.description)} />
      <JsonLd data={serviceLd(key, lang, s.name, s.description)} />
      <Breadcrumbs lang={lang} trail={[{ name: d.ui.nav.services, key: "services" }, { name: s.name, key }]} />
      <div className={`${wrap} grid gap-10 pt-8 lg:grid-cols-[minmax(0,1fr)_420px] lg:gap-16`}>
        <div>
          <PageHead bare h1={s.h1} intro={s.intro} />
          <CallButtons lang={lang} className="mt-8" />
          <div className="mt-14"><Prose sections={s.sections} /></div>
        </div>
        <aside className="hidden lg:block">
          <div className="sticky top-[110px] overflow-hidden rounded-[24px] bg-white">
            <Img name={s.image} alt={s.imageAlt} sizes="420px" className="aspect-[4/3] w-full object-cover" />
            <div className="p-6">
              <p className="text-[16px] font-medium">{d.ui.ratingLine}</p>
              <p className="mt-2 text-[15px] text-muted">{d.ui.hoursLine}</p>
              <CallButtons lang={lang} className="mt-5 [&>a]:w-full" />
            </div>
          </div>
        </aside>
      </div>
      <Reviews lang={lang} ids={s.reviewIds} />
      <Faq lang={lang} faqs={s.faqs} />
      <section className={`${wrap} pt-[90px]`}>
        <h2 className="h2">{d.ui.allServices}</h2>
        <div className="mt-8"><ServiceCards lang={lang} exclude={id} /></div>
      </section>
      <Cta lang={lang} />
    </Shell>
  );
}

export function InsurancePage({ lang }: { lang: Lang }) {
  const d = dict(lang), s = d.insurance;
  return (
    <Shell lang={lang} page="insurance">
      <JsonLd data={webPageLd("insurance", lang, s.title, s.description)} />
      <JsonLd data={serviceLd("insurance", lang, d.ui.nav.insurance, s.description)} />
      <Breadcrumbs lang={lang} trail={[{ name: d.ui.nav.insurance, key: "insurance" }]} />
      <PageHead h1={s.h1} intro={s.intro}><CallButtons lang={lang} className="mt-8" /></PageHead>
      <div className={wrap}><div className="mt-14 max-w-[880px]"><Prose sections={s.sections} /></div></div>
      <Reviews lang={lang} ids={s.reviewIds} />
      <Faq lang={lang} faqs={s.faqs} />
      <Cta lang={lang} />
    </Shell>
  );
}
