import { EstimatePage } from "@/components/pages/Other";
import { dict } from "@/lib/dict";
import { pageMeta } from "@/lib/seo";

const d = dict("es");
export const metadata = pageMeta("estimate", "es", d.estimate.title, d.estimate.description);
export default function Page() { return <EstimatePage lang="es" />; }
