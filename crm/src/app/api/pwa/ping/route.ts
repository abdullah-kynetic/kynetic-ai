export const dynamic = 'force-dynamic';

// Used by the page to tell real connectivity from a captive portal. No data, no cookies read.
export function GET() {
  return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
}
export const HEAD = GET;
