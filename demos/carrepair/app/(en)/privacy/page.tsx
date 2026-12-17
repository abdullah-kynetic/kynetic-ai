import { PrivacyPage } from "@/components/pages/Other";
import { dict } from "@/lib/dict";
import { pageMeta } from "@/lib/seo";

const d = dict("en");
export const metadata = pageMeta("privacy", "en", d.privacy.title, d.privacy.description);
export default function Page() { return <PrivacyPage lang="en" />; }
