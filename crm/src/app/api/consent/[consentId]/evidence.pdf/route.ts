import { NextResponse } from 'next/server';
import { exportConsentEvidence } from '@/server/consent';
import { moneyScope } from '@/server/money/api';
import { withApi } from '@/server/security/with-api';

export const dynamic = 'force-dynamic';

// SPEC-5-02 A12: owner or Kynetic admin only; every download writes an audit row.
export const GET = withApi(
  async (request, { params }: { params: Promise<{ consentId: string }> }) => {
    const { consentId } = await params;
    const { ctx } = await moneyScope(request, { action: 'settings.business' });
    const bytes = await exportConsentEvidence(ctx, consentId);
    return new NextResponse(Buffer.from(bytes), {
      headers: {
        'content-type': 'application/pdf',
        'content-disposition': `attachment; filename="consent-${consentId.slice(0, 8)}.pdf"`,
        'cache-control': 'no-store'
      }
    });
  }
);
