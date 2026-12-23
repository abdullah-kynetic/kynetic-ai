// S1-19: onboarding speed = whole calendar days from the client's signing date to go-live. Pure date
// math, no I/O. Dates are YYYY-MM-DD so a time zone never moves a day.
import { daysBetween } from './cancel-terms';

export type ClientSpeedInput = {
  tenantId: string;
  name: string;
  signedOn: string | null;
  goLiveOn: string | null;
};
export type ClientSpeed = ClientSpeedInput & { days: number | null };
export type SystemSpeedInput = {
  key: string;
  name: string;
  stage: string;
  liveOn: string | null;
};
export type SystemSpeed = SystemSpeedInput & { days: number | null };

/** Null when either date is missing or go-live is before signing (bad data is never shown as a number). */
export function daysToGoLive(signedOn: string | null, liveOn: string | null): number | null {
  if (!signedOn || !liveOn) return null;
  const d = daysBetween(signedOn, liveOn);
  return d < 0 ? null : d;
}

export function summarizeClients(rows: readonly ClientSpeedInput[]): {
  clients: ClientSpeed[];
  measured: number;
  averageDays: number | null;
} {
  const clients = rows.map((r) => ({
    ...r,
    days: daysToGoLive(r.signedOn, r.goLiveOn)
  }));
  const done = clients.filter((c): c is ClientSpeed & { days: number } => c.days !== null);
  const averageDays = done.length
    ? Math.round((done.reduce((n, c) => n + c.days, 0) / done.length) * 10) / 10
    : null;
  return { clients, measured: done.length, averageDays };
}

export function summarizeSystems(
  signedOn: string | null,
  rows: readonly SystemSpeedInput[]
): SystemSpeed[] {
  return rows.map((r) => ({ ...r, days: daysToGoLive(signedOn, r.liveOn) }));
}
