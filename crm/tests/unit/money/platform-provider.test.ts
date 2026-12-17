import { describe, expect, it } from 'vitest';
import {
  assertStripeTestKey,
  createStripeTestProvider,
  createStubPlatformProvider,
  getPlatformBillingProvider,
  StripeRequestError
} from '@/server/billing/platform-provider';

type Call = { url: string; init: RequestInit };
const ok = (body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });
const fakeFetch = (answers: (call: Call) => Response) => {
  const calls: Call[] = [];
  return {
    calls,
    fetchImpl: async (url: string, init: RequestInit) => {
      const call = { url, init };
      calls.push(call);
      return answers(call);
    }
  };
};
const header = (c: Call, name: string) => new Headers(c.init.headers).get(name);
const TEST_KEY = 'sk_test_' + 'x'.repeat(24);

describe('SPEC-3-02-A6 Stripe platform provider is test mode only', () => {
  it('SPEC-3-02-A6 refuses a live key, a key that is not a test key, and no key', () => {
    expect(() => assertStripeTestKey('sk_live_' + 'x'.repeat(24))).toThrow(/live/);
    expect(() => assertStripeTestKey('rk_live_' + 'x'.repeat(24))).toThrow(/live/);
    expect(() => assertStripeTestKey('pk_test_abc')).toThrow(/not a test key/);
    expect(() => assertStripeTestKey(undefined)).toThrow(/No Stripe test key/);
    expect(assertStripeTestKey(TEST_KEY)).toBe(TEST_KEY);
    expect(() => createStripeTestProvider({ secretKey: 'sk_live_' + 'x'.repeat(24) })).toThrow();
    expect(() => getPlatformBillingProvider({ PROVIDER_MODE: 'live' })).toThrow();
    expect(getPlatformBillingProvider({ PROVIDER_MODE: 'stub' }).mode).toBe('stub');
  });

  it('SPEC-3-02-A6 refuses an answer that Stripe marks as live mode', async () => {
    const f = fakeFetch(() => ok({ id: 'cus_1', livemode: true }));
    const p = createStripeTestProvider({ secretKey: TEST_KEY, fetchImpl: f.fetchImpl });
    await expect(
      p.createCustomer({ name: 'Acme', tenantId: 't', planId: 'p' }, 'plan-p-start-customer')
    ).rejects.toThrow(/live mode/);
  });
});

describe('SPEC-3-02-A3 every Stripe create is keyed by plan and step', () => {
  it('SPEC-3-02-A3 sends the idempotency key, form body and the test key on each create', async () => {
    const f = fakeFetch((c) =>
      ok(
        c.url.endsWith('/finalize')
          ? { id: 'in_1', hosted_invoice_url: 'https://invoice.stripe.com/i/test' }
          : { id: c.url.includes('invoiceitems') ? 'ii_1' : 'in_1' }
      )
    );
    const p = createStripeTestProvider({ secretKey: TEST_KEY, fetchImpl: f.fetchImpl });
    const inv = await p.createSetupInvoice(
      {
        customerId: 'cus_1',
        amountMinor: 1234,
        description: 'Deposit',
        planId: 'p',
        scheduleIndex: 0
      },
      'plan-p-start-setup-0'
    );
    expect(inv).toEqual({ id: 'in_1', hostedInvoiceUrl: 'https://invoice.stripe.com/i/test' });
    expect(f.calls.map((c) => header(c, 'idempotency-key'))).toEqual([
      'plan-p-start-setup-0-invoice',
      'plan-p-start-setup-0-item',
      'plan-p-start-setup-0-finalize'
    ]);
    for (const c of f.calls) {
      expect(header(c, 'authorization')).toBe(`Bearer ${TEST_KEY}`);
      expect(c.url.startsWith('https://api.stripe.com/v1/')).toBe(true);
    }
    const item = new URLSearchParams(String(f.calls[1]!.init.body));
    expect(item.get('amount')).toBe('1234');
    expect(item.get('currency')).toBe('usd');
    expect(item.get('invoice')).toBe('in_1');
  });

  it('SPEC-3-02-A3 the monthly subscription carries the typed amount and no default', async () => {
    const f = fakeFetch(() => ok({ id: 'sub_1', current_period_end: 1_800_000_000 }));
    const p = createStripeTestProvider({ secretKey: TEST_KEY, fetchImpl: f.fetchImpl });
    const s = await p.createSubscription(
      { customerId: 'cus_1', productId: 'prod_1', monthlyMinor: 4321, planId: 'p' },
      'plan-p-start-subscription'
    );
    expect(s.id).toBe('sub_1');
    const body = new URLSearchParams(String(f.calls[0]!.init.body));
    expect(body.get('items[0][price_data][unit_amount]')).toBe('4321');
    expect(body.get('items[0][price_data][recurring][interval]')).toBe('month');
    expect(body.get('metadata[kind]')).toBe('monthly');
  });

  it('SPEC-3-02-A3 retries 429 and 5xx twice, then fails so the saga can resume; 402 fails at once', async () => {
    let n = 0;
    const busy = fakeFetch(() => {
      n++;
      return new Response('{}', { status: n < 3 ? 503 : 200 });
    });
    const sleep = async () => {};
    const p = createStripeTestProvider({ secretKey: TEST_KEY, fetchImpl: busy.fetchImpl, sleep });
    await expect(p.createProduct({ name: 'x', planId: 'p' }, 'k-product')).rejects.toThrow(
      StripeRequestError
    );
    expect(busy.calls.length).toBe(3);
    expect(new Set(busy.calls.map((c) => header(c, 'idempotency-key')))).toEqual(
      new Set(['k-product'])
    );
    const card = fakeFetch(
      () => new Response(JSON.stringify({ error: { code: 'card_declined' } }), { status: 402 })
    );
    const q = createStripeTestProvider({ secretKey: TEST_KEY, fetchImpl: card.fetchImpl, sleep });
    await expect(q.createCustomer({ name: 'x', tenantId: 't', planId: 'p' }, 'k')).rejects.toThrow(
      /402, card_declined/
    );
    expect(card.calls.length).toBe(1);
  });

  it('SPEC-3-02-A3 the stub returns the same object for the same key, like Stripe', async () => {
    const stub = createStubPlatformProvider();
    const a = await stub.createCustomer(
      { name: 'x', tenantId: 't', planId: 'p' },
      'plan-p-start-customer'
    );
    const b = await stub.createCustomer(
      { name: 'x', tenantId: 't', planId: 'p' },
      'plan-p-start-customer'
    );
    const c = await stub.createCustomer(
      { name: 'x', tenantId: 't', planId: 'q' },
      'plan-q-start-customer'
    );
    expect(a.id).toBe(b.id);
    expect(c.id).not.toBe(a.id);
    expect(stub.calls.length).toBe(3);
  });
});
