import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import express from 'express';
import Stripe from 'stripe';
import { z } from 'zod';

class BillingRouteError extends Error {
  constructor(
    message: string,
    readonly statusCode: number
  ) {
    super(message);
  }
}

interface BillingProfile {
  plan: string;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  subscription_status: string | null;
  subscription_current_period_end: string | null;
}

const authUserSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email().nullable().optional(),
});

function readSupabaseConfig() {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? '';

  if (!url || !anonKey || !serviceRoleKey) {
    throw new BillingRouteError('Billing requires Supabase server credentials.', 503);
  }
  return { url: url.replace(/\/$/u, ''), anonKey, serviceRoleKey };
}

function readStripeConfig() {
  const secretKey = process.env.STRIPE_SECRET_KEY?.trim() ?? '';
  const priceId = process.env.STRIPE_PRICE_ID?.trim() ?? '';
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim() ?? '';
  const appBaseUrl = process.env.APP_BASE_URL?.trim() ?? '';
  const trialDaysValue = process.env.STRIPE_TRIAL_DAYS?.trim() || '7';
  const trialDays = Number(trialDaysValue);

  if (!secretKey || !priceId || !webhookSecret || !appBaseUrl) {
    throw new BillingRouteError(
      'Stripe billing is not configured. Set STRIPE_SECRET_KEY, STRIPE_PRICE_ID, STRIPE_WEBHOOK_SECRET and APP_BASE_URL.',
      503
    );
  }
  if (!Number.isInteger(trialDays) || trialDays < 0 || trialDays > 365) {
    throw new BillingRouteError('STRIPE_TRIAL_DAYS must be a whole number between 0 and 365.', 503);
  }

  let baseUrl: URL;
  try {
    baseUrl = new URL(appBaseUrl);
  } catch {
    throw new BillingRouteError('APP_BASE_URL must be a valid absolute URL.', 503);
  }
  if (baseUrl.protocol !== 'https:' && baseUrl.protocol !== 'http:') {
    throw new BillingRouteError('APP_BASE_URL must use HTTP or HTTPS.', 503);
  }

  return {
    secretKey,
    priceId,
    webhookSecret,
    trialDays,
    appBaseUrl: baseUrl.origin,
  };
}

function getStripe(secretKey: string): Stripe {
  return new Stripe(secretKey);
}

function getAdminClient(): SupabaseClient {
  const { url, serviceRoleKey } = readSupabaseConfig();
  return createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function requireSameOrigin(req: express.Request): void {
  const { appBaseUrl } = readStripeConfig();
  const origin = req.get('origin');
  let requestOrigin: string;
  try {
    if (!origin) throw new Error('Origin is missing.');
    requestOrigin = new URL(origin).origin;
  } catch {
    throw new BillingRouteError('A same-origin request is required.', 403);
  }
  if (requestOrigin !== appBaseUrl) {
    throw new BillingRouteError('A same-origin request is required.', 403);
  }
}

async function authenticateUser(req: express.Request): Promise<{ id: string; email: string | null }> {
  const { url, anonKey } = readSupabaseConfig();
  const authorization = req.get('authorization') ?? '';
  if (!authorization.startsWith('Bearer ')) {
    throw new BillingRouteError('Sign in before managing a subscription.', 401);
  }

  const token = authorization.slice('Bearer '.length).trim();
  if (!token || token.includes(' ')) {
    throw new BillingRouteError('Sign in again before managing a subscription.', 401);
  }

  const response = await fetch(`${url}/auth/v1/user`, {
    headers: { Authorization: `Bearer ${token}`, apikey: anonKey },
  });
  if (!response.ok) {
    throw new BillingRouteError('Your sign-in expired. Sign in again and retry.', 401);
  }

  const parsed = authUserSchema.safeParse(await response.json());
  if (!parsed.success) {
    throw new BillingRouteError('Could not verify the signed-in account.', 401);
  }
  return { id: parsed.data.id, email: parsed.data.email ?? null };
}

async function getProfile(userId: string): Promise<BillingProfile> {
  const { data, error } = await getAdminClient()
    .from('profiles')
    .select(
      'plan,stripe_customer_id,stripe_subscription_id,subscription_status,subscription_current_period_end'
    )
    .eq('id', userId)
    .maybeSingle();
  if (error) throw new Error('Could not load subscription status.');
  if (!data) throw new BillingRouteError('The account profile is not ready for billing.', 409);
  return data as BillingProfile;
}

async function getStripePrice(stripe: Stripe, priceId: string) {
  const price = await stripe.prices.retrieve(priceId, { expand: ['product'] });
  if (!price.active || !price.recurring) {
    throw new BillingRouteError('The configured Stripe Price must be active and recurring.', 503);
  }

  let product = price.product;
  if (typeof product === 'string') {
    product = await stripe.products.retrieve(product);
  }
  if (('deleted' in product && product.deleted) || !product.active) {
    throw new BillingRouteError('The configured Stripe product is not active.', 503);
  }

  const amountMinor = price.unit_amount ?? Number(price.unit_amount_decimal);
  if (!Number.isFinite(amountMinor) || amountMinor < 0) {
    throw new BillingRouteError('The configured Stripe Price has an invalid amount.', 503);
  }

  return {
    amountMinor,
    currency: price.currency,
    interval: price.recurring.interval,
    intervalCount: price.recurring.interval_count,
  };
}

function subscriptionProfilePatch(subscription: Stripe.Subscription): BillingProfile {
  const customerId =
    typeof subscription.customer === 'string' ? subscription.customer : subscription.customer.id;
  const periodEndUnix = Math.max(
    0,
    ...subscription.items.data.map((item) => item.current_period_end)
  );

  return {
    plan: subscription.status === 'active' || subscription.status === 'trialing' ? 'pro' : 'free',
    stripe_customer_id: customerId,
    stripe_subscription_id: subscription.id,
    subscription_status: subscription.status,
    subscription_current_period_end: periodEndUnix
      ? new Date(periodEndUnix * 1000).toISOString()
      : null,
  };
}

async function getSubscriptionStatus(stripe: Stripe, userId: string) {
  const config = readStripeConfig();
  let profile = await getProfile(userId);
  if (profile.stripe_subscription_id) {
    const latestSubscription = await stripe.subscriptions.retrieve(profile.stripe_subscription_id);
    const latestProfile = subscriptionProfilePatch(latestSubscription);
    const profilePeriodEnd = profile.subscription_current_period_end
      ? Date.parse(profile.subscription_current_period_end)
      : null;
    const latestPeriodEnd = latestProfile.subscription_current_period_end
      ? Date.parse(latestProfile.subscription_current_period_end)
      : null;
    if (
      profile.plan !== latestProfile.plan ||
      profile.stripe_customer_id !== latestProfile.stripe_customer_id ||
      profile.stripe_subscription_id !== latestProfile.stripe_subscription_id ||
      profile.subscription_status !== latestProfile.subscription_status ||
      profilePeriodEnd !== latestPeriodEnd
    ) {
      await updateProfileForSubscription(stripe, latestSubscription, userId);
      profile = await getProfile(userId);
    }
  }
  const price = await getStripePrice(stripe, config.priceId);
  const subscriptionActive =
    profile.plan === 'pro' &&
    (profile.subscription_status === 'active' || profile.subscription_status === 'trialing');
  const needsPaymentAction = ['past_due', 'unpaid', 'incomplete', 'paused'].includes(
    profile.subscription_status ?? ''
  );

  return {
    plan: profile.plan,
    subscriptionStatus: profile.subscription_status,
    currentPeriodEnd: profile.subscription_current_period_end,
    hasCustomer: Boolean(profile.stripe_customer_id),
    hasAccess: subscriptionActive,
    needsPaymentAction,
    trialDays: profile.stripe_customer_id ? 0 : config.trialDays,
    price,
  };
}

async function updateProfileForSubscription(
  stripe: Stripe,
  subscription: Stripe.Subscription,
  fallbackUserId?: string
): Promise<void> {
  const userId = fallbackUserId || subscription.metadata.supabase_user_id;
  const patch = subscriptionProfilePatch(subscription);
  const admin = getAdminClient();

  const result = userId
    ? await admin.from('profiles').update(patch).eq('id', userId).select('id').maybeSingle()
    : await admin
        .from('profiles')
        .update(patch)
        .eq('stripe_customer_id', patch.stripe_customer_id)
        .select('id')
        .maybeSingle();

  if (result.error) throw new Error('Could not sync the Stripe subscription to the account.');
  if (!result.data) {
    if (subscription.status !== 'canceled' && subscription.status !== 'incomplete_expired') {
      throw new Error('Could not find the account profile for the Stripe subscription.');
    }
    return;
  }
}

function routeError(res: express.Response, error: unknown, fallback: string): void {
  if (error instanceof BillingRouteError) {
    res.status(error.statusCode).json({ error: error.message });
    return;
  }
  console.error(fallback, error);
  res.status(500).json({ error: fallback });
}

export function registerStripeWebhookRoute(app: express.Express): void {
  app.post(
    '/api/billing/webhook',
    express.raw({ type: 'application/json', limit: '1mb' }),
    async (req, res) => {
      let event: Stripe.Event;
      try {
        const { secretKey, webhookSecret } = readStripeConfig();
        const signature = req.get('stripe-signature');
        if (!signature || !Buffer.isBuffer(req.body)) {
          throw new BillingRouteError('A valid Stripe webhook signature is required.', 400);
        }
        event = getStripe(secretKey).webhooks.constructEvent(req.body, signature, webhookSecret);
      } catch (error) {
        if (error instanceof BillingRouteError) {
          res.status(error.statusCode).json({ error: error.message });
          return;
        }
        res.status(400).json({ error: 'Stripe webhook signature verification failed.' });
        return;
      }

      try {
        const stripe = getStripe(readStripeConfig().secretKey);
        if (event.type === 'checkout.session.completed') {
          const session = event.data.object as Stripe.Checkout.Session;
          if (session.mode === 'subscription' && session.subscription) {
            const subscriptionId =
              typeof session.subscription === 'string'
                ? session.subscription
                : session.subscription.id;
            const subscription = await stripe.subscriptions.retrieve(subscriptionId);
            await updateProfileForSubscription(
              stripe,
              subscription,
              session.client_reference_id ?? undefined
            );
          }
        } else if (
          event.type === 'customer.subscription.created' ||
          event.type === 'customer.subscription.updated' ||
          event.type === 'customer.subscription.deleted' ||
          event.type === 'customer.subscription.paused' ||
          event.type === 'customer.subscription.resumed'
        ) {
          const eventSubscription = event.data.object as Stripe.Subscription;
          const latestSubscription = await stripe.subscriptions.retrieve(eventSubscription.id);
          await updateProfileForSubscription(
            stripe,
            latestSubscription
          );
        }
        res.json({ received: true });
      } catch (error) {
        console.error('Stripe webhook processing failed.', error);
        res.status(500).json({ error: 'Could not process the Stripe webhook.' });
      }
    }
  );
}

export function registerBillingRoutes(app: express.Express): void {
  app.get('/api/billing/status', async (req, res) => {
    try {
      const user = await authenticateUser(req);
      const { secretKey } = readStripeConfig();
      const status = await getSubscriptionStatus(getStripe(secretKey), user.id);
      res.json(status);
    } catch (error) {
      routeError(res, error, 'Could not load subscription status.');
    }
  });

  app.post('/api/billing/checkout', async (req, res) => {
    try {
      requireSameOrigin(req);
      const user = await authenticateUser(req);
      const config = readStripeConfig();
      const stripe = getStripe(config.secretKey);
      const profile = await getProfile(user.id);
      if (
        profile.subscription_status === 'active' ||
        profile.subscription_status === 'trialing' ||
        ['past_due', 'unpaid', 'incomplete', 'paused'].includes(profile.subscription_status ?? '')
      ) {
        throw new BillingRouteError(
          'This account already has a subscription. Open the billing portal to manage it.',
          409
        );
      }
      if (!user.email) throw new BillingRouteError('A verified account email is required.', 400);

      const price = await getStripePrice(stripe, config.priceId);
      const trialDays = profile.stripe_customer_id ? 0 : config.trialDays;
      const session = await stripe.checkout.sessions.create({
        mode: 'subscription',
        allow_promotion_codes: true,
        line_items: [{ price: config.priceId, quantity: 1 }],
        ...(profile.stripe_customer_id
          ? { customer: profile.stripe_customer_id }
          : { customer_email: user.email }),
        client_reference_id: user.id,
        metadata: { supabase_user_id: user.id },
        subscription_data: {
          metadata: { supabase_user_id: user.id },
          ...(trialDays > 0 ? { trial_period_days: trialDays } : {}),
        },
        payment_method_collection: 'always',
        success_url: `${config.appBaseUrl}/?billing=success&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${config.appBaseUrl}/?billing=cancel`,
      });
      if (!session.url) throw new BillingRouteError('Stripe did not return a checkout URL.', 502);
      res.json({ url: session.url });
    } catch (error) {
      routeError(res, error, 'Could not create a Stripe Checkout session.');
    }
  });

  app.post('/api/billing/confirm', async (req, res) => {
    try {
      requireSameOrigin(req);
      const user = await authenticateUser(req);
      const body = z
        .object({ sessionId: z.string().startsWith('cs_').max(255) })
        .safeParse(req.body);
      if (!body.success) throw new BillingRouteError('A valid Checkout session is required.', 400);

      const stripe = getStripe(readStripeConfig().secretKey);
      const session = await stripe.checkout.sessions.retrieve(body.data.sessionId);
      if (
        session.client_reference_id !== user.id ||
        session.mode !== 'subscription' ||
        session.status !== 'complete' ||
        !session.subscription
      ) {
        throw new BillingRouteError('The completed checkout could not be verified.', 403);
      }

      const subscriptionId =
        typeof session.subscription === 'string'
          ? session.subscription
          : session.subscription.id;
      const subscription = await stripe.subscriptions.retrieve(subscriptionId);
      await updateProfileForSubscription(stripe, subscription, user.id);
      res.json({ confirmed: true });
    } catch (error) {
      routeError(res, error, 'Could not confirm the Stripe Checkout session.');
    }
  });

  app.post('/api/billing/portal', async (req, res) => {
    try {
      requireSameOrigin(req);
      const user = await authenticateUser(req);
      const config = readStripeConfig();
      const profile = await getProfile(user.id);
      if (!profile.stripe_customer_id) {
        throw new BillingRouteError('No Stripe customer is linked to this account.', 409);
      }

      const session = await getStripe(config.secretKey).billingPortal.sessions.create({
        customer: profile.stripe_customer_id,
        return_url: `${config.appBaseUrl}/?billing=portal_return`,
      });
      res.json({ url: session.url });
    } catch (error) {
      routeError(res, error, 'Could not open the Stripe customer portal.');
    }
  });
}
