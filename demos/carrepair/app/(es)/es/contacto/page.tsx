import { ContactPage } from "@/components/pages/Other";
import { dict } from "@/lib/dict";
import { pageMeta } from "@/lib/seo";

const d = dict("es");
export const metadata = pageMeta("contact", "es", d.contact.title, d.contact.description);
export default function Page() { return <ContactPage lang="es" />; }
