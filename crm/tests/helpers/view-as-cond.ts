// Dependency-free on purpose: it is used inside the vi.mock factory for drizzle-orm, so it must not
// import anything that itself imports drizzle-orm (that would deadlock the mock).
export type Cond =
  | { t: 'eq'; name: string; val: unknown }
  | { t: 'null'; name: string }
  | { t: 'and'; c: Cond[] };

type Col = { name: string };
export const drizzleMock = async (importOriginal: () => Promise<Record<string, unknown>>) => ({
  ...(await importOriginal()),
  eq: (col: Col, val: unknown): Cond => ({ t: 'eq', name: col.name, val }),
  isNull: (col: Col): Cond => ({ t: 'null', name: col.name }),
  and: (...c: (Cond | undefined)[]): Cond => ({ t: 'and', c: c.filter(Boolean) as Cond[] })
});
