import { estimateIntakeResponse } from '@/server/shop/estimates';

export const dynamic = 'force-dynamic';

// Audatex estimate intake. Off unless ESTIMATE_INTAKE_ENABLED is true. Signed with the tenant's own
// estimate secret; the Origin check does not apply to /api/hooks.
export async function POST(
  request: Request,
  { params }: { params: Promise<{ tenantKey: string }> }
) {
  const { tenantKey } = await params;
  return estimateIntakeResponse(request, tenantKey);
}
