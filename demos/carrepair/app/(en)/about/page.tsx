import { AboutPage } from "@/components/pages/Other";
import { dict } from "@/lib/dict";
import { pageMeta } from "@/lib/seo";

const d = dict("en");
export const metadata = pageMeta("about", "en", d.about.title, d.about.description);
export default function Page() { return <AboutPage lang="en" />; }
