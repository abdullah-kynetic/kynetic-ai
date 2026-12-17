import { InsurancePage } from "@/components/pages/Services";
import { dict } from "@/lib/dict";
import { pageMeta } from "@/lib/seo";

const d = dict("en");
export const metadata = pageMeta("insurance", "en", d.insurance.title, d.insurance.description);
export default function Page() { return <InsurancePage lang="en" />; }
