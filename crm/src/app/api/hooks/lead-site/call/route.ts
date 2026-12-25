import { handleTrackingCall } from '@/server/lead-sites/http';

export const dynamic = 'force-dynamic';

// A tracking-number call event, Twilio status-callback shaped. Stub provider only (PROVIDER_MODE=stub).
export async function POST(request: Request) {
  return handleTrackingCall(request);
}
