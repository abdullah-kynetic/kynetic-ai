import { AboutPage } from "@/components/pages/Other";
import { dict } from "@/lib/dict";
import { pageMeta } from "@/lib/seo";

const d = dict("es");
export const metadata = pageMeta("about", "es", d.about.title, d.about.description);
export default function Page() { return <AboutPage lang="es" />; }
