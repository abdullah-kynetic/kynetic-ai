// SPEC-2-05 section 9, busy-time half. One interface for every staff calendar the portal reads.
// Only busy time is read: no titles, attendees or descriptions ever leave the provider adapter.

export type BusyEvent = {
  /** The calendar's own id for the event. */
  externalEventId: string;
  startsAt: Date;
  endsAt: Date;
  /** Google `transparency`: only `opaque` events block time. */
  transparency: 'opaque' | 'transparent';
  /** A deleted or cancelled event, which frees its time. */
  cancelled: boolean;
};

export interface ExternalCalendarProvider {
  readonly id: 'google' | 'fake';
  /**
   * Busy events on one calendar in a window, read with that connection's own access token.
   * Errors are ProviderError: code `unauthorized` (401) means the sign-in was revoked or expired.
   */
  listBusy(i: { calendarId: string; token: string; from: Date; to: Date }): Promise<BusyEvent[]>;
}
