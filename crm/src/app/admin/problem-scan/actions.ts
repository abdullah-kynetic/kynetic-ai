'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { decideAdminAccess } from '@/server/admin';
import { getEnv } from '@/server/env';
import { AppError } from '@/server/errors';
import { passiveGet } from '@/server/problem-scan/passive';
import { inputsFromCsv } from '@/server/problem-scan/leads';
import * as store from '@/server/problem-scan/store';
import type { PhoneLine, ScanInput } from '@/server/problem-scan/types';
import { withPlatform } from '@/server/tenancy';

// Staff-only actions. Every one checks PROBLEM_SCAN_ENABLED first. Scans read public pages (GET only) and
// never submit a form, call, text or email any business.

async function staff() {
  if (!getEnv().PROBLEM_SCAN_ENABLED) throw new AppError('NOT_FOUND');
  const access = await decideAdminAccess(await headers());
  if (access.kind !== 'ok') throw new AppError('FORBIDDEN');
  return { userId: access.user.id, role: access.role };
}

const text = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const numberOrNull = (v: string) => {
  if (!v) return null;
  const n = Number(v.replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};
const back = (msg: string, path = '/admin/problem-scan') =>
  redirect(`${path}${path.includes('?') ? '&' : '?'}msg=${encodeURIComponent(msg)}`);

const reviewsSchema = z.array(
  z.object({
    date: z.string().optional(),
    rating: z.number().optional(),
    text: z.string().optional(),
    ownerReply: z.boolean().optional()
  })
);
const gbpSchema = z.object({
  photos: z.number().optional(),
  postsLast90d: z.number().optional(),
  hours: z.boolean().optional(),
  categories: z.array(z.string()).optional(),
  services: z.array(z.string()).optional()
});
const adsSchema = z.object({
  selfActiveAds: z.number(),
  competitors: z.array(
    z.object({ name: z.string(), activeAds: z.number(), longestRunningDays: z.number().optional() })
  )
});

function optionalJson<T>(raw: string, schema: z.ZodType<T>, label: string): T | undefined {
  if (!raw) return undefined;
  try {
    return schema.parse(JSON.parse(raw));
  } catch {
    throw new AppError('VALIDATION_FAILED', {
      message: `${label} is not valid JSON in the expected shape.`
    });
  }
}

/** "Name, review count, rating" per line. */
function competitorsFrom(raw: string) {
  return raw
    .split('\n')
    .map((l) => l.split(',').map((x) => x.trim()))
    .filter((p) => p[0] && Number(p[1]) > 0)
    .map((p) => ({ name: p[0], reviewCount: Number(p[1]), rating: p[2] ? Number(p[2]) : null }));
}

function deps() {
  return { fetcher: passiveGet, pageSpeedKey: getEnv().GOOGLE_PAGESPEED_API_KEY };
}

export async function scanManualAction(formData: FormData) {
  const ctx = await staff();
  let input: ScanInput;
  try {
    input = {
      name: text(formData, 'name'),
      website: text(formData, 'website'),
      metro: text(formData, 'metro'),
      city: text(formData, 'city'),
      state: text(formData, 'state').toUpperCase(),
      category: text(formData, 'category'),
      rating: numberOrNull(text(formData, 'rating')),
      reviewCount: numberOrNull(text(formData, 'reviewCount')),
      phoneLineType: text(formData, 'phoneLineType') as PhoneLine,
      registeredYear: numberOrNull(text(formData, 'registeredYear')),
      linkedinStaff: numberOrNull(text(formData, 'linkedinStaff')),
      locations: numberOrNull(text(formData, 'locations')),
      competitors: competitorsFrom(text(formData, 'competitors')),
      reviews: optionalJson(text(formData, 'reviews'), reviewsSchema, 'Reviews'),
      gbp: optionalJson(text(formData, 'gbp'), gbpSchema, 'Profile fields'),
      ads: optionalJson(text(formData, 'ads'), adsSchema, 'Ad Library numbers')
    };
  } catch (e) {
    if (e instanceof AppError) return back(e.message);
    throw e;
  }
  const prospectId = text(formData, 'prospectId');
  try {
    const row = await withPlatform(ctx, async (tx) => {
      const made = await store.createScan(tx, input, {
        source: prospectId ? 'prospect' : 'manual',
        prospectId,
        createdBy: ctx.userId
      });
      return store.executeScan(tx, made.id, deps());
    });
    revalidatePath('/admin/problem-scan');
    return back(`Scanned ${row.businessName}.`, `/admin/problem-scan/${row.id}`);
  } catch (e) {
    if (e instanceof AppError) return back(e.message);
    throw e;
  }
}

/** Lead rows pasted as CSV (a whole metro, up to 60). Each row is queued for the worker; the page shows progress. */
export async function scanCsvAction(formData: FormData) {
  const ctx = await staff();
  const rows = inputsFromCsv(text(formData, 'csv'), text(formData, 'metro').toLowerCase());
  if (!rows.length)
    return back(
      'Paste lead rows with a header line (name, website, metro, rating, review_count, ...).'
    );
  const queued: string[] = [];
  const skipped: string[] = [];
  for (const input of rows.slice(0, store.QUEUE_LIMIT)) {
    try {
      await withPlatform(ctx, async (tx) => {
        const made = await store.createScan(tx, input, {
          source: 'lead_row',
          createdBy: ctx.userId
        });
        await store.enqueueScan(tx, made.id);
      });
      queued.push(input.name);
    } catch (e) {
      skipped.push(`${input.name} (${e instanceof AppError ? e.message : 'failed'})`);
    }
  }
  if (rows.length > store.QUEUE_LIMIT)
    skipped.push(
      `${rows.length - store.QUEUE_LIMIT} more rows not queued (limit ${store.QUEUE_LIMIT} per paste)`
    );
  revalidatePath('/admin/problem-scan');
  return back(
    `Queued ${queued.length}. Skipped ${skipped.length}${skipped.length ? `: ${skipped.join('; ')}` : ''}.`
  );
}

export async function rescanAction(formData: FormData) {
  const ctx = await staff();
  const id = text(formData, 'id');
  try {
    await withPlatform(ctx, (tx) => store.executeScan(tx, id, deps()));
  } catch (e) {
    if (e instanceof AppError) return back(e.message, `/admin/problem-scan/${id}`);
    throw e;
  }
  revalidatePath(`/admin/problem-scan/${id}`);
  return back('Scanned again.', `/admin/problem-scan/${id}`);
}
