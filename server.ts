import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { config as loadEnv } from 'dotenv';
import { z } from 'zod';
import { registerAccountRoutes } from './accountServer.ts';
import { registerBillingRoutes, registerStripeWebhookRoute } from './billingServer.ts';
import { registerTikTokRoutes } from './tiktokServer.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

loadEnv({ path: [path.resolve(__dirname, '.env.local'), path.resolve(__dirname, '.env')] });

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const ttsBodySchema = z.object({
  text: z.string().trim().min(1).max(800),
  voice: z.string().trim().min(1).max(128).default('Ashley'),
  speed: z.number().min(0.5).max(1.5).optional(),
  tone: z.string().trim().max(240).optional(),
});

// Simple sliding-window rate limiter per authenticated user or IP
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 900;
const PROJECT_RATE_LIMIT_KEY = 'inworld-tts-project';
const rateBuckets = new Map<string, number[]>();

function checkRateLimit(key: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  if (rateBuckets.size > 500) {
    for (const [k, list] of rateBuckets.entries()) {
      const fresh = list.filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
      if (fresh.length === 0) rateBuckets.delete(k);
      else rateBuckets.set(k, fresh);
    }
  }
  const prev = rateBuckets.get(key) ?? [];
  const active = prev.filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
  if (active.length >= RATE_LIMIT_MAX_REQUESTS) {
    const oldest = active[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((RATE_LIMIT_WINDOW_MS - (now - oldest)) / 1000));
    rateBuckets.set(key, active);
    return { allowed: false, retryAfterSec };
  }
  active.push(now);
  rateBuckets.set(key, active);
  return { allowed: true, retryAfterSec: 0 };
}

class TtsProviderError extends Error {
  constructor(
    message: string,
    readonly statusCode: number
  ) {
    super(message);
  }
}

async function synthesizeWithInworld(params: {
  apiKey: string;
  text: string;
  voice: string;
  speed?: number;
  tone?: string;
}): Promise<{ audioContent: string; model: string }> {
  const text = params.tone
    ? `[${params.tone.replace(/^\[|\]$/g, '')}] ${params.text}`
    : params.text;
  if (text.length > 2_000) {
    throw new TtsProviderError('Voice line and tone must fit within 2,000 characters.', 400);
  }

  const response = await fetch('https://api.inworld.ai/tts/v1/voice', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Basic ${params.apiKey}`,
    },
    body: JSON.stringify({
      text,
      voiceId: params.voice,
      modelId: 'inworld-tts-2',
      language: 'en-US',
      deliveryMode: 'BALANCED',
      audioConfig: {
        audioEncoding: 'WAV',
        sampleRateHertz: 48_000,
        ...(typeof params.speed === 'number' ? { speakingRate: params.speed } : {}),
      },
    }),
  });

  const payload = (await response.json().catch(() => ({}))) as {
    audioContent?: string;
    usage?: { modelId?: string };
    error?: { message?: string };
    message?: string;
  };

  if (!response.ok) {
    throw new TtsProviderError(
      payload.error?.message || payload.message || `Inworld TTS-2 failed (${response.status}).`,
      response.status
    );
  }
  if (!payload.audioContent) {
    throw new TtsProviderError('Inworld TTS-2 returned empty audio.', 502);
  }
  return { audioContent: payload.audioContent, model: payload.usage?.modelId || 'inworld-tts-2' };
}

async function resolveCallerKey(req: express.Request): Promise<{ ok: boolean; key: string }> {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  const authHeader = req.headers.authorization;

  // When Supabase auth is configured, require a valid Bearer token on every TTS request
  if (supabaseUrl && supabaseKey) {
    if (!authHeader?.startsWith('Bearer ')) {
      return { ok: false, key: '' };
    }
    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) return { ok: false, key: '' };
    try {
      const verifyRes = await fetch(`${supabaseUrl.replace(/\/$/, '')}/auth/v1/user`, {
        headers: {
          Authorization: `Bearer ${token}`,
          apikey: supabaseKey,
        },
      });
      if (!verifyRes.ok) {
        return { ok: false, key: '' };
      }
      const userData = (await verifyRes.json()) as { id?: string };
      if (!userData.id) return { ok: false, key: '' };
      return { ok: true, key: `user:${userData.id}` };
    } catch {
      return { ok: false, key: '' };
    }
  }

  // Fallback to IP key for local workspace mode when Supabase is not configured
  const forwarded = req.headers['x-forwarded-for'];
  const ip =
    (typeof forwarded === 'string' ? forwarded.split(',')[0]?.trim() : req.ip) || 'unknown';
  return { ok: true, key: `ip:${ip}` };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  const appBaseUrl = process.env.APP_BASE_URL?.trim();
  const allowedApiOrigin = appBaseUrl ? new URL(appBaseUrl).origin : null;
  app.use('/api', (req, res, next) => {
    const origin = req.get('Origin');
    if (origin && origin === allowedApiOrigin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.vary('Origin');
    }
    if (req.method === 'OPTIONS') {
      if (!origin || !allowedApiOrigin || origin !== allowedApiOrigin) {
        res.status(403).json({ error: 'Origin not allowed.' });
        return;
      }
      res.status(204).end();
      return;
    }
    next();
  });
  registerStripeWebhookRoute(app);
  app.use(express.json({ limit: '1mb' }));
  registerBillingRoutes(app);
  registerAccountRoutes(app);
  registerTikTokRoutes(app);

  app.get('/api/tts/voices', async (req, res) => {
    const caller = await resolveCallerKey(req);
    if (!caller.ok) {
      res.status(401).json({ error: 'Invalid or expired session token.' });
      return;
    }

    const inworldApiKey = process.env.INWORLD_API_KEY?.trim();
    if (!inworldApiKey) {
      res.status(503).json({
        error: 'Inworld TTS-2 is not configured. Set INWORLD_API_KEY in .env.local and restart the server.',
      });
      return;
    }

    try {
      const url = new URL('https://api.inworld.ai/voices/v1/voices');
      url.searchParams.set('filter', 'lang_code="en"');
      url.searchParams.set('pageSize', '2000');
      const response = await fetch(url, {
        headers: { Authorization: `Basic ${inworldApiKey}` },
      });
      const payload = (await response.json().catch(() => ({}))) as {
        voices?: Array<{
          voiceId?: string;
          displayName?: string;
          description?: string;
          languageCode?: string;
        }>;
        error?: { message?: string };
        message?: string;
      };
      if (!response.ok) {
        throw new TtsProviderError(
          payload.error?.message || payload.message || `Could not load Inworld voices (${response.status}).`,
          response.status
        );
      }
      res.json({
        voices: (payload.voices ?? [])
          .filter((voice) => typeof voice.voiceId === 'string' && voice.voiceId.length > 0)
          .map((voice) => ({
            voiceId: voice.voiceId,
            displayName: voice.displayName,
            description: voice.description,
            languageCode: voice.languageCode,
          })),
      });
    } catch (err) {
      if (err instanceof TtsProviderError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      const message = err instanceof Error ? err.message : 'Could not load Inworld voices.';
      res.status(502).json({ error: message });
    }
  });

  app.post('/api/tts', async (req, res) => {
    const caller = await resolveCallerKey(req);
    if (!caller.ok) {
      res.status(401).json({ error: 'Invalid or expired session token.' });
      return;
    }

    const parsed = ttsBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid voice generation request.',
      });
      return;
    }

    const inworldApiKey = process.env.INWORLD_API_KEY?.trim();
    if (!inworldApiKey) {
      res.status(503).json({
        error: 'Inworld TTS-2 is not configured. Set INWORLD_API_KEY in .env.local and restart the server.',
      });
      return;
    }

    const rate = checkRateLimit(caller.key);
    const projectRate = rate.allowed
      ? checkRateLimit(PROJECT_RATE_LIMIT_KEY)
      : { allowed: true, retryAfterSec: 0 };
    const limitedRate = !rate.allowed ? rate : !projectRate.allowed ? projectRate : null;
    if (limitedRate) {
      res.setHeader('Retry-After', String(limitedRate.retryAfterSec));
      res.status(429).json({
        error: `Inworld TTS rate limit reached. Retry in ${limitedRate.retryAfterSec}s.`,
        retryAfterSec: limitedRate.retryAfterSec,
      });
      return;
    }

    try {
      const audio = await synthesizeWithInworld({
        apiKey: inworldApiKey,
        text: parsed.data.text,
        voice: parsed.data.voice,
        speed: parsed.data.speed,
        tone: parsed.data.tone,
      });
      res.json({
        audioBase64: audio.audioContent,
        mimeType: 'audio/wav',
        model: audio.model,
      });
    } catch (err) {
      if (err instanceof TtsProviderError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      const message = err instanceof Error ? err.message : 'Voice generation failed.';
      res.status(502).json({ error: message });
    }
  });

  // Unknown API routes return clean JSON 404
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}

void startServer();
