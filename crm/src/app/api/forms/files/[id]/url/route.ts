import { NextResponse } from 'next/server';
import { contactsActorScope } from '@/server/contacts';
import { AppError } from '@/server/errors';
import { getFormFileUrl } from '@/server/forms';
import { requireModule } from '@/server/modules';
import { withApi } from '@/server/security/with-api';

export const dynamic = 'force-dynamic';

// SPEC-5-06 section 5: a portal user who may read the business's data gets a five-minute link to a
// file a visitor attached. Each link is audited; a file that is not clean answers 409.
export const GET = withApi(async (request, { params }: { params: Promise<{ id: string }> }) => {
  const scope = await contactsActorScope(request.headers);
  if (!scope) throw new AppError('FORBIDDEN');
  await requireModule(scope.ctx, 'forms');
  const { id } = await params;
  const data = await getFormFileUrl(scope.ctx, scope.actor, id);
  return NextResponse.json({ ok: true, data }, { headers: { 'Cache-Control': 'no-store' } });
});
