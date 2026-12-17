import { ReviewsPage } from "@/components/pages/Other";
import { dict } from "@/lib/dict";
import { pageMeta } from "@/lib/seo";

const d = dict("en");
export const metadata = pageMeta("reviews", "en", d.reviewsPage.title, d.reviewsPage.description);
export default function Page() { return <ReviewsPage lang="en" />; }
