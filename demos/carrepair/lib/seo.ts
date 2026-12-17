import type { Metadata } from "next";
import { INDEXABLE, SITE_URL, site } from "./site";
import { href, type Lang, type PageKey } from "./routes";

export const abs = (path: string) => `${SITE_URL}${path}`;

// One function builds every page's metadata: unique title and description, canonical URL,
// hreflang links to the matching page in the other language, social cards, and the noindex switch.
export function pageMeta(key: PageKey, lang: Lang, title: string, description: string): Metadata {
  const url = abs(href(key, lang));
  return {
    metadataBase: new URL(SITE_URL),
    title: { absolute: title },
    description,
    alternates: {
      canonical: url,
      languages: { en: abs(href(key, "en")), es: abs(href(key, "es")), "x-default": abs(href(key, "en")) },
    },
    robots: INDEXABLE ? { index: true, follow: true } : { index: false, follow: false },
    openGraph: {
      type: "website", url, title, description, siteName: site.name,
      locale: lang === "es" ? "es_US" : "en_US", alternateLocale: lang === "es" ? "en_US" : "es_US",
      images: [{ url: abs("/opt/og.jpg"), width: 1200, height: 630, alt: site.name }],
    },
    twitter: { card: "summary_large_image", title, description, images: [abs("/opt/og.jpg")] },
    icons: { icon: [{ url: "/icon-192.png", sizes: "192x192" }, { url: "/icon-512.png", sizes: "512x512" }], apple: "/apple-touch-icon.png" },
    formatDetection: { telephone: true },
  };
}
