const COPY: Record<string, string> = {
  sent: 'Sent.',
  queued: 'Saved to the queue. Nothing leaves while sending is switched off.',
  blocked: 'Nothing was sent. The attempt was recorded and stopped.',
  away: 'Nothing was sent. The shop is away, so calls and messages wait.',
  no_address: 'Nothing was sent. No contact on this shop uses your email address.'
};

export function SendNotice({ notice }: { notice?: string }) {
  const text = notice ? COPY[notice] : undefined;
  if (!text) return null;
  return (
    <p role='status' className='text-sm' data-testid='send-notice'>
      {text}
    </p>
  );
}
