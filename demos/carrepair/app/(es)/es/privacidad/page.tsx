import { PrivacyPage } from "@/components/pages/Other";
import { dict } from "@/lib/dict";
import { pageMeta } from "@/lib/seo";

const d = dict("es");
export const metadata = pageMeta("privacy", "es", d.privacy.title, d.privacy.description);
export default function Page() { return <PrivacyPage lang="es" />; }
