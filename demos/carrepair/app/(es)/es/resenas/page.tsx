import { ReviewsPage } from "@/components/pages/Other";
import { dict } from "@/lib/dict";
import { pageMeta } from "@/lib/seo";

const d = dict("es");
export const metadata = pageMeta("reviews", "es", d.reviewsPage.title, d.reviewsPage.description);
export default function Page() { return <ReviewsPage lang="es" />; }
