import { en } from "@/lib/content/en";
import { ALL_PAGES, SERVICE_IDS, href } from "@/lib/routes";
import { abs } from "@/lib/seo";
import { site } from "@/lib/site";

export const dynamic = "force-static";

// A plain text summary for AI assistants. Only facts that are also on the site.
export function GET() {
  const svc = SERVICE_IDS.map((id) => `- [${en.services[id].name}](${abs(href(`service:${id}`, "en"))}): ${en.services[id].card}`).join("\n");
  const body = `# ${site.name}

> Auto body and collision repair shop in Dallas, Texas, open since ${site.founded}. Free estimates. Works with all insurance companies and with customers paying out-of-pocket. ${site.rating} stars on Google from ${site.reviewCountText} reviews.

- Address: ${site.street}, ${site.city}, ${site.region} ${site.zip}
- Phone and text: ${site.phone}
- Email: ${site.email}
- Hours: Monday to Friday, 8:00 AM to 6:00 PM
- Google Maps: ${site.mapsCid}
- Website languages: English and Spanish (${abs("/es/")})

## Services
${svc}

## Key pages
- [Free estimate](${abs(href("estimate", "en"))}): send photos of the damage for a free estimate
- [Insurance claims](${abs(href("insurance", "en"))}): how claims work, and the Texas law that lets the policyholder choose the shop
- [Reviews](${abs(href("reviews", "en"))})
- [Before and after](${abs(href("gallery", "en"))})
- [About](${abs(href("about", "en"))})
- [Contact](${abs(href("contact", "en"))})

## All pages
${ALL_PAGES.map((k) => `- ${abs(href(k, "en"))}`).join("\n")}
`;
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
