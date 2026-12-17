import { GalleryPage } from "@/components/pages/Other";
import { dict } from "@/lib/dict";
import { pageMeta } from "@/lib/seo";

const d = dict("en");
export const metadata = pageMeta("gallery", "en", d.gallery.title, d.gallery.description);
export default function Page() { return <GalleryPage lang="en" />; }
