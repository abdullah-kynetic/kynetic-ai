import { HomePage } from "@/components/pages/Home";
import { dict } from "@/lib/dict";
import { pageMeta } from "@/lib/seo";

const d = dict("en");
export const metadata = pageMeta("home", "en", d.home.title, d.home.description);
export default function Page() { return <HomePage lang="en" />; }
