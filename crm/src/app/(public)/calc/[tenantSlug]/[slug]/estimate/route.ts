import { postEstimatePage, type Params } from '@/server/public-render/quote-calculator-http';

export const dynamic = 'force-dynamic';

export async function POST(request: Request, ctx: { params: Promise<Params> }) {
  return postEstimatePage(request, await ctx.params);
}
