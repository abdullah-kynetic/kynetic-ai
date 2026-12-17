import { ServicesHubPage } from "@/components/pages/Services";
import { dict } from "@/lib/dict";
import { pageMeta } from "@/lib/seo";

const d = dict("es");
export const metadata = pageMeta("services", "es", d.servicesHub.title, d.servicesHub.description);
export default function Page() { return <ServicesHubPage lang="es" />; }
