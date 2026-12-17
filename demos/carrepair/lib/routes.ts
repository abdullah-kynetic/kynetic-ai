export type Lang = "en" | "es";
export const LANGS: Lang[] = ["en", "es"];

export type ServiceId = "collision" | "bumper" | "dent" | "paint" | "headlight";
export const SERVICE_IDS: ServiceId[] = ["collision", "bumper", "dent", "paint", "headlight"];

export const serviceSlugs: Record<ServiceId, Record<Lang, string>> = {
  collision: { en: "collision-repair", es: "reparacion-de-colisiones" },
  bumper: { en: "bumper-fender-repair", es: "reparacion-de-defensas-y-salpicaderas" },
  dent: { en: "dent-scratch-hail-repair", es: "abolladuras-rayones-y-granizo" },
  paint: { en: "auto-paint-color-matching", es: "pintura-e-igualacion-de-color" },
  headlight: { en: "headlight-mirror-suspension-repair", es: "faros-espejos-y-suspension" },
};

export type PageKey =
  | "home" | "services" | "insurance" | "estimate" | "reviews" | "gallery" | "about" | "contact" | "privacy"
  | `service:${ServiceId}`;

const paths: Record<Exclude<PageKey, `service:${string}`>, Record<Lang, string>> = {
  home: { en: "/", es: "/es/" },
  services: { en: "/services/", es: "/es/servicios/" },
  insurance: { en: "/insurance-claims/", es: "/es/reclamos-de-seguro/" },
  estimate: { en: "/estimate/", es: "/es/cotizacion/" },
  reviews: { en: "/reviews/", es: "/es/resenas/" },
  gallery: { en: "/gallery/", es: "/es/galeria/" },
  about: { en: "/about/", es: "/es/nosotros/" },
  contact: { en: "/contact/", es: "/es/contacto/" },
  privacy: { en: "/privacy/", es: "/es/privacidad/" },
};

export function href(key: PageKey, lang: Lang): string {
  if (key.startsWith("service:")) {
    const id = key.slice(8) as ServiceId;
    return `${paths.services[lang]}${serviceSlugs[id][lang]}/`;
  }
  return paths[key as keyof typeof paths][lang];
}

export const ALL_PAGES: PageKey[] = [
  "home", "services", ...SERVICE_IDS.map((id) => `service:${id}` as PageKey),
  "insurance", "estimate", "reviews", "gallery", "about", "contact", "privacy",
];

export const other = (l: Lang): Lang => (l === "en" ? "es" : "en");
