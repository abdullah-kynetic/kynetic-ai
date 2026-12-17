import { GalleryPage } from "@/components/pages/Other";
import { dict } from "@/lib/dict";
import { pageMeta } from "@/lib/seo";

const d = dict("es");
export const metadata = pageMeta("gallery", "es", d.gallery.title, d.gallery.description);
export default function Page() { return <GalleryPage lang="es" />; }
