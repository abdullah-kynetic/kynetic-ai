import { notFound } from "next/navigation";
import { ServicePage } from "@/components/pages/Services";
import { dict } from "@/lib/dict";
import { pageMeta } from "@/lib/seo";
import { SERVICE_IDS, serviceSlugs, type ServiceId } from "@/lib/routes";

const lang = "es" as const;
const idFor = (slug: string) => SERVICE_IDS.find((id) => serviceSlugs[id][lang] === slug);

export const dynamicParams = false;
export function generateStaticParams() { return SERVICE_IDS.map((id) => ({ slug: serviceSlugs[id][lang] })); }

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const id = idFor((await params).slug) as ServiceId;
  const s = dict(lang).services[id];
  return pageMeta(`service:${id}`, lang, s.title, s.description);
}

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const id = idFor((await params).slug);
  if (!id) notFound();
  return <ServicePage lang={lang} id={id} />;
}
