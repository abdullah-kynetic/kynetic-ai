// Pure helpers behind the tax settings, collections and usage rebilling screens (SPEC-3-10, 3-09, 3-08).
// Kept free of React so the rules the screens rely on are unit tested.

export const MAX_TAX_BPS = 3000;

/** "7.25" or "7.25%" to basis points; null when not a plain number from 0 to 30. */
export function percentToBps(text: string): number | null {
  const t = text.replace(/[%\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const bps = Math.round(Number(t) * 100);
  return bps > MAX_TAX_BPS ? null : bps;
}

export function bpsToPercent(bps: number | null): string {
  if (bps === null) return '';
  return (bps / 100).toFixed(2).replace(/\.?0+$/, '');
}

const ACTION_LABEL: Record<string, string> = {
  pending_approval: 'Waiting for your approval',
  approved: 'Approved, sending',
  sending: 'Sending',
  sent: 'Sent',
  blocked: 'Held back',
  skipped: 'Skipped',
  cancelled: 'Cancelled'
};
export const actionLabel = (status: string) => ACTION_LABEL[status] ?? status;

/** Only a waiting reminder can be approved or skipped. */
export const actionCanDecide = (status: string) => status === 'pending_approval';

const RUN_LABEL: Record<string, string> = {
  preview: 'Preview',
  approved: 'Approved',
  invoiced: 'On the client invoice',
  skipped: 'Skipped'
};
export const runLabel = (status: string) => RUN_LABEL[status] ?? status;

/** A month can be approved only as a preview, with the flag on, and unknown-cost days acknowledged. */
export function rebillApproveState(
  run: {
    status: string;
    hasUnknownCost: boolean;
  },
  flagOn: boolean
): 'ok' | 'needs_ack' | 'flag_off' | 'not_preview' {
  if (run.status !== 'preview') return 'not_preview';
  if (!flagOn) return 'flag_off';
  return run.hasUnknownCost ? 'needs_ack' : 'ok';
}
