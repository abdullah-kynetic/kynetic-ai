'use client';

/** One JSON call to a money route. Returns the server's error sentence so the screen can show it and keep the entries. */
export async function callApi<T = unknown>(
  path: string,
  method: 'POST' | 'PATCH' | 'PUT',
  body?: unknown,
  headers?: Record<string, string>
): Promise<{ ok: true; data: T } | { ok: false; message: string }> {
  try {
    const res = await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const json = (await res.json().catch(() => ({}))) as {
      error?: { message?: string };
      message?: string;
    };
    if (!res.ok)
      return {
        ok: false,
        message: json.error?.message || json.message || 'Could not save. Your entries are kept.'
      };
    return { ok: true, data: json as T };
  } catch {
    return { ok: false, message: 'Could not save. Your entries are kept.' };
  }
}

/** "12.50" or "$1,250" to cents; null when it is not a plain amount. */
export function toMinor(text: string): number | null {
  const t = text.replace(/[$,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}
