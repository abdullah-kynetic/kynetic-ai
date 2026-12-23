import { getCalculatorPage, type Params } from '@/server/public-render/quote-calculator-http';

// SPEC-S4-A5 hosted quote calculator page.
export const dynamic = 'force-dynamic';

export async function GET(request: Request, ctx: { params: Promise<Params> }) {
  return getCalculatorPage(request, await ctx.params);
}
