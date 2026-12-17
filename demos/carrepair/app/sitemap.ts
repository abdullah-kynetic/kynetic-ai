import type { MetadataRoute } from "next";
import { ALL_PAGES, href } from "@/lib/routes";
import { abs } from "@/lib/seo";

export const dynamic = "force-static";

export default function sitemap(): MetadataRoute.Sitemap {
  return ALL_PAGES.flatMap((key) =>
    (["en", "es"] as const).map((lang) => ({
      url: abs(href(key, lang)),
      changeFrequency: "monthly" as const,
      priority: key === "home" ? 1 : key.startsWith("service:") || key === "estimate" ? 0.8 : 0.6,
      alternates: { languages: { en: abs(href(key, "en")), es: abs(href(key, "es")), "x-default": abs(href(key, "en")) } },
    })),
  );
}
