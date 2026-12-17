// JSON-LD structured data. Typed with schema-dts so a wrong property fails the type check.
// No aggregateRating or Review markup on purpose: Google does not show stars for a business's own reviews of itself.
import type { AutoBodyShop, BreadcrumbList, FAQPage, Service, WebPage, WebSite, WithContext } from "schema-dts";
import { SITE_URL, site } from "./site";
import { href, SERVICE_IDS, type Lang, type PageKey } from "./routes";
import { dict } from "./dict";
import type { QA } from "./content/en";

const BIZ = `${SITE_URL}/#business`;
const WEBSITE = `${SITE_URL}/#website`;
const abs = (p: string) => `${SITE_URL}${p}`;

export function businessLd(lang: Lang): WithContext<AutoBodyShop> {
  const d = dict(lang);
  return {
    "@context": "https://schema.org",
    "@type": "AutoBodyShop",
    "@id": BIZ,
    name: site.name,
    url: abs(href("home", lang)),
    telephone: site.tel,
    email: site.email,
    image: [abs("/opt/og.jpg"), abs("/opt/tacomaAfter-1600.webp")],
    logo: abs("/opt/logo-600.png"),
    description: d.home.description,
    foundingDate: site.founded,
    address: { "@type": "PostalAddress", streetAddress: site.street, addressLocality: site.city, addressRegion: site.region, postalCode: site.zip, addressCountry: site.country },
    geo: { "@type": "GeoCoordinates", latitude: site.geo.lat, longitude: site.geo.lng },
    hasMap: site.mapsUrl,
    openingHoursSpecification: [{ "@type": "OpeningHoursSpecification", dayOfWeek: site.hours.days.map((x) => `https://schema.org/${x}`) as never, opens: site.hours.open, closes: site.hours.close }],
    areaServed: [{ "@type": "City", name: "Dallas", sameAs: "https://en.wikipedia.org/wiki/Dallas" }],
    sameAs: [site.mapsCid, site.facebook, site.instagram, ...site.listings],
    hasOfferCatalog: {
      "@type": "OfferCatalog",
      name: d.servicesHub.h1,
      itemListElement: [
        ...SERVICE_IDS.map((id) => ({ "@type": "Offer" as const, itemOffered: { "@type": "Service" as const, name: d.services[id].name, url: abs(href(`service:${id}`, lang)) } })),
        { "@type": "Offer" as const, itemOffered: { "@type": "Service" as const, name: d.insurance.h1.replace(/ in Dallas, TX| en Dallas, TX/, ""), url: abs(href("insurance", lang)) } },
      ],
    },
  };
}

export function websiteLd(lang: Lang): WithContext<WebSite> {
  return { "@context": "https://schema.org", "@type": "WebSite", "@id": WEBSITE, url: SITE_URL + "/", name: site.name, inLanguage: ["en-US", "es-US"], publisher: { "@id": BIZ } };
}

export function webPageLd(key: PageKey, lang: Lang, name: string, description: string): WithContext<WebPage> {
  const url = abs(href(key, lang));
  return { "@context": "https://schema.org", "@type": "WebPage", "@id": `${url}#webpage`, url, name, description, inLanguage: lang === "es" ? "es-US" : "en-US", isPartOf: { "@id": WEBSITE }, about: { "@id": BIZ } };
}

export function serviceLd(key: PageKey, lang: Lang, name: string, description: string): WithContext<Service> {
  return {
    "@context": "https://schema.org", "@type": "Service", name, description, url: abs(href(key, lang)),
    serviceType: name, provider: { "@id": BIZ }, areaServed: { "@type": "City", name: "Dallas" },
  };
}

export function faqLd(faqs: QA[]): WithContext<FAQPage> {
  return {
    "@context": "https://schema.org", "@type": "FAQPage",
    mainEntity: faqs.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
  };
}

export function breadcrumbLd(items: { name: string; path: string }[]): WithContext<BreadcrumbList> {
  return {
    "@context": "https://schema.org", "@type": "BreadcrumbList",
    itemListElement: items.map((it, i) => ({ "@type": "ListItem", position: i + 1, name: it.name, item: abs(it.path) })),
  };
}
