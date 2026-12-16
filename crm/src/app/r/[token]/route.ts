import { sql } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import { hashLinkToken } from "@/server/reviews/auto";

// SPEC-2-07 click redirect. Public. The token is random, hashed in the database, and carries no PII.
// An unknown token is a 404. The click is recorded once.
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  if (!/^[0-9a-f]{32}$/.test(token))
    return new Response("Not found", { status: 404 });
  const rows = await getDb().execute<{ review_redirect_target: string | null }>(
    sql`select review_redirect_target(${hashLinkToken(token)})`,
  );
  const url = Array.from(rows)[0]?.review_redirect_target;
  if (!url) return new Response("Not found", { status: 404 });
  return Response.redirect(url, 302);
}
