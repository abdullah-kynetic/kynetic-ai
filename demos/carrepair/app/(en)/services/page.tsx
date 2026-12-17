import { ServicesHubPage } from "@/components/pages/Services";
import { dict } from "@/lib/dict";
import { pageMeta } from "@/lib/seo";

const d = dict("en");
export const metadata = pageMeta("services", "en", d.servicesHub.title, d.servicesHub.description);
export default function Page() { return <ServicesHubPage lang="en" />; }
