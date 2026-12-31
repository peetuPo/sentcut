import { z } from 'zod';
import { apiUrl } from './paths.ts';
import { supabase } from './supabase.ts';

const billingPriceSchema = z.object({
  amountMinor: z.number().finite().nonnegative(),
  currency: z.string().length(3),
  interval: z.enum(['day', 'week', 'month', 'year']),
  intervalCount: z.number().int().positive(),
});

const billingStatusSchema = z.object({
  plan: z.string(),
  subscriptionStatus: z.string().nullable(),
  currentPeriodEnd: z.string().nullable(),
  hasCustomer: z.boolean(),
  hasAccess: z.boolean(),
  needsPaymentAction: z.boolean(),
  trialDays: z.number().int().nonnegative(),
  price: billingPriceSchema,
});

export type BillingPrice = z.infer<typeof billingPriceSchema>;
export type BillingStatus = z.infer<typeof billingStatusSchema>;

export function formatBillingPrice(price: BillingPrice): string {
  const formatter = new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency: price.currency.toUpperCase(),
  });
  const fractionDigits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
  return formatter.format(price.amountMinor / 10 ** fractionDigits);
}

export function formatBillingInterval(price: BillingPrice): string {
  if (price.intervalCount === 1) return price.interval;
  return `every ${price.intervalCount} ${price.interval}s`;
}

async function getAccessToken(): Promise<string> {
  if (!supabase) throw new Error('Billing is available only for signed-in accounts.');
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  const token = data.session?.access_token;
  if (!token) throw new Error('Your sign-in expired. Sign in again and retry.');
  return token;
}

async function billingRequest<T>(
  path: string,
  schema: z.ZodType<T>,
  method: 'GET' | 'POST' = 'GET',
  body?: unknown
): Promise<T> {
  const token = await getAccessToken();
  const response = await fetch(apiUrl(path), {
    method,
    credentials: 'same-origin',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 404) {
      throw new Error(
        'Billing server not found. GitHub Pages only hosts the website; deploy the Express server and set VITE_API_BASE_URL to its public URL.'
      );
    }
    const errorPayload = z.object({ error: z.string() }).safeParse(payload);
    throw new Error(
      errorPayload.success ? errorPayload.data.error : `Billing request failed (${response.status}).`
    );
  }
  return schema.parse(payload);
}

export function fetchBillingStatus(): Promise<BillingStatus> {
  return billingRequest('/api/billing/status', billingStatusSchema);
}

const urlResponseSchema = z.object({ url: z.string().url() });

export async function createCheckoutSession(): Promise<string> {
  const { url } = await billingRequest(
    '/api/billing/checkout',
    urlResponseSchema,
    'POST'
  );
  return url;
}

export async function createBillingPortalSession(): Promise<string> {
  const { url } = await billingRequest(
    '/api/billing/portal',
    urlResponseSchema,
    'POST'
  );
  return url;
}

export function confirmCheckoutSession(sessionId: string): Promise<{ confirmed: boolean }> {
  return billingRequest(
    '/api/billing/confirm',
    z.object({ confirmed: z.boolean() }),
    'POST',
    { sessionId }
  );
}
