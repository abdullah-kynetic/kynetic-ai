import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { DemoView, EndedView } from '@/components/demo-generator/demo-view';
import { getEnv } from '@/server/env';
import { parseShareKey, isBot } from '@/server/demo-generator/share';
import { lookupShare, recordView } from '@/server/demo-generator/store';
import { withSystem } from '@/server/tenancy';
import { PROBLEMS } from '@/server/demo-generator/constants';

export const dynamic = 'force-dynamic';
// Never indexed: the page, the header from the root layout, and this tag all say so.
export const metadata: Metadata = {
  title: 'Kynetic Remodel, by Kynetic AI',
  robots: { index: false, follow: false, nocache: true }
};

// Public share page. No login. Shows only this demo's own sample data. Off unless both flags are on.
export default async function DemoSharePage({ params }: { params: Promise<{ shareKey: string }> }) {
  const env = getEnv();
  if (!env.DEMO_GENERATOR_ENABLED || !env.DEMO_SHARE_LINKS_ENABLED) notFound();
  const parts = parseShareKey((await params).shareKey);
  if (!parts) notFound();
  const ua = (await headers()).get('user-agent');
  const result = await withSystem(async (tx) => {
    const r = await lookupShare(tx, parts.slug, parts.token);
    if (r.kind === 'ok' && !isBot(ua))
      await recordView(
        tx,
        r.demo.id,
        PROBLEMS[r.demo.mainProblem as keyof typeof PROBLEMS].module,
        ua
      );
    return r;
  });
  if (result.kind === 'not_found') notFound();
  if (result.kind === 'ended') return <EndedView />;
  return <DemoView outputs={result.outputs} values={result.values} />;
}
