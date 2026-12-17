import type { ReactNode } from "react";
import type { Lang } from "@/lib/routes";

const BEACON = process.env.NEXT_PUBLIC_CF_BEACON || "";

export function RootHtml({ lang, children }: { lang: Lang; children: ReactNode }) {
  return (
    <html lang={lang}>
      <body>
        {children}
        {BEACON && (
          <script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon={JSON.stringify({ token: BEACON })} />
        )}
      </body>
    </html>
  );
}
