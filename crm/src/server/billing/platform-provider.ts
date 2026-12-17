import { createHash } from 'node:crypto';
import { AppError } from '../errors';

// SPEC-3-02 section 9. Kynetic's own Stripe account (platform mode, not Connect), test mode only.
// Two implementations: a stub with a call log (PROVIDER_MODE=stub, tests) and a Stripe test-mode client.
// Every create carries an idempotency key derived from the plan id and the saga step, so a re-run of the
// start saga returns the same Stripe objects instead of making new ones. Amounts are typed by the admin;
// nothing here has a default price.

export type PlatformCustomerInput = { name: string; tenantId: string; planId: string };
export type PlatformSubscriptionInput = {
  customerId: string;
  productId: string;
  monthlyMinor: number;
  planId: string;
};
export type PlatformInvoiceInput = {
  customerId: string;
  amountMinor: number;
  description: string;
  planId: string;
  scheduleIndex: number;
};

export interface PlatformBillingProvider {
  readonly mode: 'stub' | 'stripe_test';
  createCustomer(input: PlatformCustomerInput, idempotencyKey: string): Promise<{ id: string }>;
  createProduct(
    input: { name: string; planId: string },
    idempotencyKey: string
  ): Promise<{ id: string }>;
  createSubscription(
    input: PlatformSubscriptionInput,
    idempotencyKey: string
  ): Promise<{ id: string; currentPeriodEnd: string | null }>;
  /** One finalized one-time invoice for a setup installment. Returns the hosted page when Stripe has one. */
  createSetupInvoice(
    input: PlatformInvoiceInput,
    idempotencyKey: string
  ): Promise<{ id: string; hostedInvoiceUrl: string | null }>;
  /**
   * SPEC-3-08. One pending invoice item on the client's Stripe customer. Stripe adds pending items to the
   * customer's next subscription invoice. A negative amount is a credit (a usage adjustment).
   */
  createInvoiceItem(
    input: PlatformInvoiceItemInput,
    idempotencyKey: string
  ): Promise<{ id: string }>;
}

export type PlatformInvoiceItemInput = {
  customerId: string;
  amountMinor: number;
  description: string;
  runId: string;
  meter: string;
};

export type StubCall = { method: string; idempotencyKey: string; id: string };

/** Deterministic stub: the same idempotency key always returns the same object, like Stripe does. */
export function createStubPlatformProvider(): PlatformBillingProvider & { calls: StubCall[] } {
  const seen = new Map<string, string>();
  const calls: StubCall[] = [];
  const make = (method: string, prefix: string, key: string): string => {
    const id =
      seen.get(key) ??
      `${prefix}_stub_${createHash('sha256').update(key).digest('hex').slice(0, 16)}`;
    seen.set(key, id);
    calls.push({ method, idempotencyKey: key, id });
    return id;
  };
  return {
    mode: 'stub',
    calls,
    async createCustomer(_input, key) {
      return { id: make('createCustomer', 'cus', key) };
    },
    async createProduct(_input, key) {
      return { id: make('createProduct', 'prod', key) };
    },
    async createSubscription(_input, key) {
      return { id: make('createSubscription', 'sub', key), currentPeriodEnd: null };
    },
    async createSetupInvoice(_input, key) {
      return { id: make('createSetupInvoice', 'in', key), hostedInvoiceUrl: null };
    },
    async createInvoiceItem(_input, key) {
      return { id: make('createInvoiceItem', 'ii', key) };
    }
  };
}

const LIVE_KEY = /^(sk|rk)_live_/;
const TEST_KEY = /^(sk|rk)_test_/;

/** Refuses any key that is not a Stripe test key (SPEC-3-02-A6). The key itself is never logged. */
export function assertStripeTestKey(key: string | undefined): string {
  if (!key) throw new AppError('FORBIDDEN', { message: 'No Stripe test key is set.' });
  if (LIVE_KEY.test(key))
    throw new AppError('FORBIDDEN', { message: 'A live Stripe key is configured; refusing.' });
  if (!TEST_KEY.test(key))
    throw new AppError('FORBIDDEN', { message: 'The Stripe key is not a test key; refusing.' });
  return key;
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export class StripeRequestError extends Error {
  constructor(
    readonly status: number,
    readonly stripeCode: string | null
  ) {
    super(`Stripe request failed (${status}${stripeCode ? `, ${stripeCode}` : ''})`);
    this.name = 'StripeRequestError';
  }
}

function form(params: Record<string, string | number | undefined>): string {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) body.append(k, String(v));
  return body.toString();
}

/**
 * Stripe test-mode client. Writes time out after 15 s; 429 and 5xx are retried twice, then thrown so the
 * saga records the failed step and can be resumed. 4xx is thrown at once (a 402 is a card error).
 */
export function createStripeTestProvider(opts: {
  secretKey: string | undefined;
  fetchImpl?: FetchLike;
  baseUrl?: string;
  sleep?: (ms: number) => Promise<void>;
}): PlatformBillingProvider {
  const key = assertStripeTestKey(opts.secretKey);
  const doFetch: FetchLike = opts.fetchImpl ?? ((url, init) => fetch(url, init));
  const base = opts.baseUrl ?? 'https://api.stripe.com';
  const sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));

  async function post(
    path: string,
    params: Record<string, string | number | undefined>,
    idempotencyKey: string
  ): Promise<Record<string, unknown>> {
    for (let attempt = 0; ; attempt++) {
      const res = await doFetch(`${base}${path}`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${key}`,
          'content-type': 'application/x-www-form-urlencoded',
          'idempotency-key': idempotencyKey
        },
        body: form(params),
        signal: AbortSignal.timeout(15_000)
      });
      const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (res.ok) {
        if (json.livemode === true)
          throw new AppError('FORBIDDEN', { message: 'Stripe answered in live mode; refusing.' });
        return json;
      }
      const retryable = res.status === 429 || res.status >= 500;
      if (retryable && attempt < 2) {
        await sleep(500 * 2 ** attempt);
        continue;
      }
      const err = (json.error ?? {}) as { code?: string };
      throw new StripeRequestError(res.status, err.code ?? null);
    }
  }

  const id = (o: Record<string, unknown>) => {
    if (typeof o.id !== 'string') throw new StripeRequestError(200, 'missing_id');
    return o.id;
  };

  return {
    mode: 'stripe_test',
    async createCustomer(input, k) {
      const o = await post(
        '/v1/customers',
        {
          name: input.name,
          'metadata[tenant_id]': input.tenantId,
          'metadata[plan_id]': input.planId
        },
        k
      );
      return { id: id(o) };
    },
    async createProduct(input, k) {
      const o = await post(
        '/v1/products',
        { name: input.name, 'metadata[plan_id]': input.planId },
        k
      );
      return { id: id(o) };
    },
    async createSubscription(input, k) {
      const o = await post(
        '/v1/subscriptions',
        {
          customer: input.customerId,
          'items[0][price_data][currency]': 'usd',
          'items[0][price_data][product]': input.productId,
          'items[0][price_data][unit_amount]': input.monthlyMinor,
          'items[0][price_data][recurring][interval]': 'month',
          payment_behavior: 'default_incomplete',
          'metadata[kind]': 'monthly',
          'metadata[plan_id]': input.planId
        },
        k
      );
      const end = typeof o.current_period_end === 'number' ? o.current_period_end : null;
      return { id: id(o), currentPeriodEnd: end ? new Date(end * 1000).toISOString() : null };
    },
    async createSetupInvoice(input, k) {
      const invoice = await post(
        '/v1/invoices',
        {
          customer: input.customerId,
          auto_advance: 'false',
          pending_invoice_items_behavior: 'exclude',
          'metadata[kind]': 'setup',
          'metadata[plan_id]': input.planId,
          'metadata[schedule_index]': input.scheduleIndex
        },
        `${k}-invoice`
      );
      const invoiceId = id(invoice);
      await post(
        '/v1/invoiceitems',
        {
          customer: input.customerId,
          invoice: invoiceId,
          amount: input.amountMinor,
          currency: 'usd',
          description: input.description
        },
        `${k}-item`
      );
      const final = await post(`/v1/invoices/${invoiceId}/finalize`, {}, `${k}-finalize`);
      const url = typeof final.hosted_invoice_url === 'string' ? final.hosted_invoice_url : null;
      return { id: invoiceId, hostedInvoiceUrl: url };
    },
    async createInvoiceItem(input, k) {
      const o = await post(
        '/v1/invoiceitems',
        {
          customer: input.customerId,
          amount: input.amountMinor,
          currency: 'usd',
          description: input.description,
          'metadata[kind]': 'usage',
          'metadata[rebill_run_id]': input.runId,
          'metadata[meter]': input.meter
        },
        k
      );
      return { id: id(o) };
    }
  };
}

/** Stub under PROVIDER_MODE=stub; otherwise the Stripe test client, which refuses anything but a test key. */
export function getPlatformBillingProvider(env: {
  PROVIDER_MODE: 'live' | 'stub';
  STRIPE_SECRET_KEY?: string;
}): PlatformBillingProvider {
  if (env.PROVIDER_MODE === 'stub') return createStubPlatformProvider();
  return createStripeTestProvider({ secretKey: env.STRIPE_SECRET_KEY });
}
