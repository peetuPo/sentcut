import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type express from 'express';
import Stripe from 'stripe';

const STORAGE_BUCKETS = ['media', 'voice-clips', 'thumbnails'] as const;
const STORAGE_PAGE_SIZE = 1000;
const STORAGE_DELETE_BATCH_SIZE = 100;
type AccountStorage = SupabaseClient['storage'];

class AccountRouteError extends Error {
  constructor(
    message: string,
    readonly statusCode: number
  ) {
    super(message);
  }
}

function readAccountEnvironment() {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const anonKey = (
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    ''
  ).trim();
  if (!url || !anonKey) {
    throw new AccountRouteError(
      'Account deletion is not configured. Contact sentcut.support@gmail.com for help.',
      503
    );
  }
  return { url, anonKey };
}

function readServiceRoleKey(): string {
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!serviceRoleKey) {
    throw new AccountRouteError(
      'Account deletion is not configured. Contact sentcut.support@gmail.com for help.',
      503
    );
  }
  return serviceRoleKey;
}

function requireSameOrigin(req: express.Request): void {
  const origin = req.get('origin');
  let parsedOrigin: URL;
  try {
    if (!origin) throw new Error('Origin is missing.');
    parsedOrigin = new URL(origin);
  } catch {
    throw new AccountRouteError('A same-origin request is required.', 403);
  }
  if (parsedOrigin.origin !== `${req.protocol}://${req.get('host')}`) {
    throw new AccountRouteError('A same-origin request is required.', 403);
  }
}

async function getAuthenticatedUserId(
  req: express.Request,
  url: string,
  anonKey: string
): Promise<string> {
  const authorization = req.get('authorization') ?? '';
  if (!authorization.startsWith('Bearer ')) {
    throw new AccountRouteError('Sign in again before deleting your account.', 401);
  }
  const token = authorization.slice('Bearer '.length).trim();
  if (!token || token.includes(' ')) {
    throw new AccountRouteError('Sign in again before deleting your account.', 401);
  }

  const response = await fetch(`${url.replace(/\/$/u, '')}/auth/v1/user`, {
    headers: { Authorization: `Bearer ${token}`, apikey: anonKey },
  });
  if (!response.ok) {
    throw new AccountRouteError('Your sign-in expired. Sign in again and retry.', 401);
  }
  const user = (await response.json()) as { id?: string };
  if (!user.id || !/^[0-9a-f-]{36}$/iu.test(user.id)) {
    throw new AccountRouteError('Could not verify the signed-in account.', 401);
  }
  return user.id;
}

async function listStorageFiles(
  storage: AccountStorage,
  bucket: string,
  folder: string,
  depth = 0
): Promise<string[]> {
  if (depth > 12) {
    throw new Error('Account storage contains an unexpectedly deep folder tree.');
  }

  const files: string[] = [];
  for (let offset = 0; ; offset += STORAGE_PAGE_SIZE) {
    const { data, error } = await storage.from(bucket).list(folder, {
      limit: STORAGE_PAGE_SIZE,
      offset,
    });
    if (error) throw new Error(`Could not list account files in storage bucket "${bucket}".`);
    if (!data?.length) break;

    for (const entry of data) {
      const path = `${folder}/${entry.name}`;
      if (entry.id) {
        files.push(path);
      } else {
        files.push(...(await listStorageFiles(storage, bucket, path, depth + 1)));
      }
    }
    if (data.length < STORAGE_PAGE_SIZE) break;
  }
  return files;
}

async function removeAccountStorage(
  storage: AccountStorage,
  userId: string
): Promise<void> {
  for (const bucket of STORAGE_BUCKETS) {
    const files = await listStorageFiles(storage, bucket, userId);
    for (let start = 0; start < files.length; start += STORAGE_DELETE_BATCH_SIZE) {
      const { error } = await storage
        .from(bucket)
        .remove(files.slice(start, start + STORAGE_DELETE_BATCH_SIZE));
      if (error) {
        throw new Error(`Could not remove account files from storage bucket "${bucket}".`);
      }
    }
  }
}

export function registerAccountRoutes(app: express.Express): void {
  app.post('/api/account/delete', async (req, res) => {
    try {
      requireSameOrigin(req);
      const { url, anonKey } = readAccountEnvironment();
      const userId = await getAuthenticatedUserId(req, url, anonKey);
      const serviceRoleKey = readServiceRoleKey();
      const adminClient = createClient(url, serviceRoleKey, {
        auth: { autoRefreshToken: false, persistSession: false },
      });

      const { data: profile, error: profileError } = await adminClient
        .from('profiles')
        .select('stripe_subscription_id,subscription_status')
        .eq('id', userId)
        .maybeSingle();
      if (profileError) throw new Error('Could not load account billing information.');
      if (
        profile?.stripe_subscription_id &&
        profile.subscription_status !== 'canceled' &&
        profile.subscription_status !== 'incomplete_expired'
      ) {
        const stripeKey = process.env.STRIPE_SECRET_KEY?.trim();
        if (!stripeKey) {
          throw new AccountRouteError(
            'Could not cancel your subscription. Contact sentcut.support@gmail.com before deleting your account.',
            503
          );
        }
        const stripe = new Stripe(stripeKey);
        const subscription = await stripe.subscriptions.retrieve(profile.stripe_subscription_id);
        if (subscription.status !== 'canceled' && subscription.status !== 'incomplete_expired') {
          await stripe.subscriptions.cancel(subscription.id);
        }
      }

      await removeAccountStorage(adminClient.storage, userId);
      const { error } = await adminClient.auth.admin.deleteUser(userId);
      if (error) throw new Error('Could not delete the account and its associated records.');

      res.json({ deleted: true });
    } catch (error) {
      if (error instanceof AccountRouteError) {
        res.status(error.statusCode).json({ error: error.message });
        return;
      }
      console.error('Account deletion failed.', error);
      res.status(500).json({
        error:
          error instanceof Error
            ? error.message
            : 'Could not complete account deletion. Contact sentcut.support@gmail.com.',
      });
    }
  });
}
