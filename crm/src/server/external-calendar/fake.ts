import { ProviderError } from '../adapters/errors';
import type { BusyEvent, ExternalCalendarProvider } from './types';

/** In-memory staff calendar for tests. No network. Records each call (without the token). */
export class FakeExternalCalendarProvider implements ExternalCalendarProvider {
  readonly id = 'fake' as const;
  readonly events = new Map<string, BusyEvent[]>();
  readonly calls: { calendarId: string; from: Date; to: Date; tokenMatched: boolean }[] = [];
  /** The token a connection is expected to present; a different one is answered with 401. */
  expectedToken: string | null = null;
  /** Set to make every call fail with this error until cleared. */
  failWith: ProviderError | null = null;

  async listBusy(i: { calendarId: string; token: string; from: Date; to: Date }) {
    const tokenMatched = this.expectedToken === null || i.token === this.expectedToken;
    this.calls.push({ calendarId: i.calendarId, from: i.from, to: i.to, tokenMatched });
    if (this.failWith) throw this.failWith;
    if (!tokenMatched) throw new ProviderError('permanent', 'unauthorized', 'Invalid credentials');
    return (this.events.get(i.calendarId) ?? []).filter(
      (e) => e.startsAt < i.to && e.endsAt > i.from
    );
  }

  /** Test helper: an event put on the staff member's calendar outside the portal. */
  add(calendarId: string, e: Partial<BusyEvent> & Pick<BusyEvent, 'startsAt' | 'endsAt'>) {
    const list = this.events.get(calendarId) ?? [];
    list.push({
      externalEventId: e.externalEventId ?? `fake_evt_${list.length + 1}`,
      transparency: 'opaque',
      cancelled: false,
      ...e
    });
    this.events.set(calendarId, list);
  }
}
