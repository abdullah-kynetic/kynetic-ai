import { InsurancePage } from "@/components/pages/Services";
import { dict } from "@/lib/dict";
import { pageMeta } from "@/lib/seo";

const d = dict("es");
export const metadata = pageMeta("insurance", "es", d.insurance.title, d.insurance.description);
export default function Page() { return <InsurancePage lang="es" />; }
