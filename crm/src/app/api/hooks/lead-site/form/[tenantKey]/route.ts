import { handleFormPreflight, handleSiteForm } from '@/server/lead-sites/http';

export const dynamic = 'force-dynamic';

// A rank-and-rent site's request form. Off unless LEAD_SITE_INTAKE_ENABLED. The site's origin must be on
// its lead_sites row; there is no signature because a static page cannot hold a secret.
export async function POST(
  request: Request,
  { params }: { params: Promise<{ tenantKey: string }> }
) {
  return handleSiteForm(request, (await params).tenantKey);
}
export async function OPTIONS(
  request: Request,
  { params }: { params: Promise<{ tenantKey: string }> }
) {
  return handleFormPreflight(request, (await params).tenantKey);
}
