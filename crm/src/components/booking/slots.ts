// Pure helpers for the public booking picker (SPEC-2-02). Times show in the business time zone.
export type SlotDay = { date: string; label: string; slots: { iso: string; label: string }[] };

export function groupSlotsByDay(isoSlots: string[], timeZone: string): SlotDay[] {
  const day = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  });
  const dayLabel = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'long',
    month: 'long',
    day: 'numeric'
  });
  const time = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' });
  const out: SlotDay[] = [];
  for (const iso of isoSlots.toSorted()) {
    const at = new Date(iso);
    const date = day.format(at);
    let bucket = out.find((d) => d.date === date);
    if (!bucket) {
      bucket = { date, label: dayLabel.format(at), slots: [] };
      out.push(bucket);
    }
    bucket.slots.push({ iso, label: time.format(at) });
  }
  return out;
}

/** "Wednesday, December 16 at 2:30 PM CST". The zone abbreviation is always shown. */
export function describeSlot(iso: string, timeZone: string): string {
  const at = new Date(iso);
  const date = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'long',
    month: 'long',
    day: 'numeric'
  }).format(at);
  const time = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short'
  }).format(at);
  return `${date} at ${time}`;
}

/** True when the visitor's browser zone shows a different clock time than the business. */
export function zoneDiffers(iso: string, businessZone: string, browserZone: string): boolean {
  if (businessZone === browserZone) return false;
  const f = (z: string) =>
    new Intl.DateTimeFormat('en-US', { timeZone: z, hour: 'numeric', minute: '2-digit' }).format(
      new Date(iso)
    );
  return f(businessZone) !== f(browserZone);
}
