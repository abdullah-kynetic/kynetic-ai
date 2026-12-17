import { EstimatePage } from "@/components/pages/Other";
import { dict } from "@/lib/dict";
import { pageMeta } from "@/lib/seo";

const d = dict("en");
export const metadata = pageMeta("estimate", "en", d.estimate.title, d.estimate.description);
export default function Page() { return <EstimatePage lang="en" />; }
