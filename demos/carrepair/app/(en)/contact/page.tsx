import { ContactPage } from "@/components/pages/Other";
import { dict } from "@/lib/dict";
import { pageMeta } from "@/lib/seo";

const d = dict("en");
export const metadata = pageMeta("contact", "en", d.contact.title, d.contact.description);
export default function Page() { return <ContactPage lang="en" />; }
