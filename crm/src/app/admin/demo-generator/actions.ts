'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { decideAdminAccess } from '@/server/admin';
import { getEnv } from '@/server/env';
import { AppError } from '@/server/errors';
import { withPlatform } from '@/server/tenancy';
import { fetchLogoDataUri, pullBrand } from '@/server/demo-generator/brand-pull';
import { PROBLEM_IDS, type ProblemId } from '@/server/demo-generator/constants';
import {
  cardsFromRankingCsv,
  cardsFromScanJson,
  manualCard,
  planBatch,
  type ProblemCard
} from '@/server/demo-generator/problem-card';
import * as store from '@/server/demo-generator/store';
import { toDemoCard, type ScanCard } from '@/server/problem-scan/card';
import * as scanStore from '@/server/problem-scan/store';

async function staff() {
  if (!getEnv().DEMO_GENERATOR_ENABLED) throw new AppError('NOT_FOUND');
  const access = await decideAdminAccess(await headers());
  if (access.kind !== 'ok') throw new AppError('FORBIDDEN');
  return { userId: access.user.id, role: access.role };
}

const text = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const isProblem = (v: string): v is ProblemId => (PROBLEM_IDS as readonly string[]).includes(v);
const back = (msg: string, path = '/admin/demo-generator') =>
  redirect(`${path}?msg=${encodeURIComponent(msg)}`);

async function createFromCard(
  ctx: { userId: string; role: 'admin' | 'va' },
  card: ProblemCard,
  extra: { ownerFirstName?: string; competitorName?: string; notes?: string }
) {
  const brand = await pullBrand(card.name, card.website);
  const logo = brand.logoUrl ? await fetchLogoDataUri(brand.logoUrl.value) : null;
  return withPlatform(ctx, (tx) =>
    store.createDemo(tx, { card, brand, logoDataUri: logo, createdBy: ctx.userId, ...extra })
  );
}

/** The manual form: name, website, metro, the system to demo, optional owner, competitor, notes. */
export async function createManualDemoAction(formData: FormData) {
  const ctx = await staff();
  const main = text(formData, 'mainProblem');
  const second = text(formData, 'secondProblem');
  if (!isProblem(main)) return back('Pick the main problem.');
  const form = {
    name: text(formData, 'name'),
    website: text(formData, 'website'),
    metro: text(formData, 'metro'),
    mainProblem: main
  };
  // Hand-off from the problem scan: use its evidence while the main problem is still the scan's primary.
  // A changed main problem falls back to the plain manual card, so evidence never points at the wrong problem.
  let card: ProblemCard = manualCard(form);
  const scanId = text(formData, 'scanId');
  if (scanId && getEnv().PROBLEM_SCAN_ENABLED) {
    const scanCard = await withPlatform(ctx, async (tx) => {
      const row = await scanStore.getScan(tx, scanId);
      return row?.status === 'done' ? (row.card as unknown as ScanCard) : null;
    });
    const fromScan = scanCard ? toDemoCard(scanCard) : null;
    if (fromScan && fromScan.mainProblem === main)
      card = { ...fromScan, name: form.name, website: form.website, metro: form.metro };
  }
  if (isProblem(second) && second !== main) {
    card.secondProblem = second;
  }
  try {
    const row = await createFromCard(ctx, card, {
      ownerFirstName: text(formData, 'owner'),
      competitorName: text(formData, 'competitor'),
      notes: text(formData, 'notes')
    });
    revalidatePath('/admin/demo-generator');
    return back(`Queued: ${row.businessName}`, `/admin/demo-generator/${row.id}`);
  } catch (e) {
    if (e instanceof AppError) return back(e.message);
    throw e;
  }
}

/** Import by batch number: batch 1 = ranks 1 to 5. Weak-only main problems are skipped and reported. */
export async function importBatchAction(formData: FormData) {
  const ctx = await staff();
  const batch = Number(text(formData, 'batch'));
  const raw = text(formData, 'scan');
  if (!Number.isInteger(batch) || batch < 1 || !raw)
    return back('Paste the scan output and a batch number.');
  let cards: ProblemCard[];
  try {
    cards = raw.startsWith('{') ? cardsFromScanJson(JSON.parse(raw)) : cardsFromRankingCsv(raw);
  } catch {
    return back('The scan output could not be read.');
  }
  const plan = planBatch(cards, batch);
  const made: string[] = [];
  const skipped = plan.skipped.map((s) => `${s.card.name} (${s.reason})`);
  for (const card of plan.toQueue) {
    try {
      const row = await createFromCard(ctx, card, {});
      made.push(row.businessName);
    } catch (e) {
      skipped.push(`${card.name} (${e instanceof AppError ? e.message : 'failed'})`);
    }
  }
  revalidatePath('/admin/demo-generator');
  return back(
    `Batch ${batch}: queued ${made.length}${made.length ? ` (${made.join(', ')})` : ''}. Skipped ${skipped.length}${skipped.length ? `: ${skipped.join('; ')}` : ''}.`
  );
}

export async function demoAction(formData: FormData) {
  const ctx = await staff();
  const id = text(formData, 'id');
  const op = text(formData, 'op');
  const path = `/admin/demo-generator/${id}`;
  try {
    await withPlatform(ctx, async (tx) => {
      switch (op) {
        case 'revoke':
          return store.revokeDemo(tx, id);
        case 'unrevoke':
          return store.unrevokeDemo(tx, id);
        case 'archive':
          return store.archiveDemo(tx, id);
        case 'resume':
          return store.resumeAfterReview(tx, id);
        case 'build_now':
          await store.buildNow(tx, id);
          return;
        case 'expiry': {
          const days = Number(text(formData, 'days'));
          if (!Number.isFinite(days) || days < 1 || days > 365)
            throw new AppError('VALIDATION_FAILED', { message: 'Days must be 1 to 365.' });
          return store.setExpiry(tx, id, new Date(Date.now() + days * 86_400_000));
        }
        case 'loom':
          return store.setLoomUrl(tx, id, text(formData, 'loomUrl') || null);
        case 'brand': {
          const file = formData.get('logo');
          let logoDataUri: string | null | undefined;
          if (file instanceof File && file.size > 0) {
            if (file.size > 300_000 || !/^image\/(png|jpeg|webp|gif|svg\+xml)$/.test(file.type))
              throw new AppError('VALIDATION_FAILED', {
                message: 'The logo must be a PNG, JPG, WebP, GIF or SVG under 300 KB.'
              });
            logoDataUri = `data:${file.type};base64,${Buffer.from(await file.arrayBuffer()).toString('base64')}`;
          }
          const hex = (k: string) =>
            /^#[0-9a-fA-F]{6}$/.test(text(formData, k)) ? text(formData, k) : undefined;
          return store.overrideBrand(tx, id, {
            name: text(formData, 'name') || undefined,
            primary: hex('primary'),
            accent: hex('accent'),
            logoDataUri
          });
        }
        default:
          throw new AppError('VALIDATION_FAILED', { message: 'Unknown action.' });
      }
    });
  } catch (e) {
    if (e instanceof AppError) return back(e.message, path);
    throw e;
  }
  revalidatePath(path);
  revalidatePath('/admin/demo-generator');
  return back('Saved.', path);
}

export async function readNotificationsAction() {
  const ctx = await staff();
  await withPlatform(ctx, (tx) => store.markNotificationsRead(tx));
  revalidatePath('/admin/demo-generator');
  redirect('/admin/demo-generator');
}
