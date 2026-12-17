import "./globals.css";
import type { Metadata } from "next";
import { RootHtml } from "@/components/RootHtml";
import { Shell } from "@/components/Shell";
import { NotFoundBody } from "@/components/pages/Other";
import { en } from "@/lib/content/en";

export const metadata: Metadata = { title: en.notFound.title, description: "This page could not be found. AA Auto Body Shop in Dallas, TX offers free estimates for collision repair and paint. Call (214) 541-2788.", robots: { index: false, follow: true } };

export default function GlobalNotFound() {
  return (
    <RootHtml lang="en">
      <Shell lang="en" page="home"><NotFoundBody lang="en" /></Shell>
    </RootHtml>
  );
}
