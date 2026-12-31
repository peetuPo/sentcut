import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from 'crypto';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const TOKEN_STORE_PATH = path.join(__dirname, '.local-data', 'tiktok-tokens.enc');
const SESSION_COOKIE = 'mvs_tiktok_session';
const SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const TIKTOK_API_BASE = 'https://open.tiktokapis.com';
const MAX_VIDEO_BYTES = 4 * 1024 * 1024 * 1024;
const MAX_UPLOAD_CHUNK_BYTES = 64_000_000;
const LARGE_UPLOAD_CHUNK_BYTES = 32_000_000;

interface TikTokTokens {
  accessToken: string;
  refreshToken: string;
  openId: string;
  scopes: string[];
  accessTokenExpiresAt: number;
  refreshTokenExpiresAt: number;
}

interface TikTokOAuthState {
  value: string;
  expiresAt: number;
}

interface TikTokCreatorInfo {
  creator_username?: string;
  creator_nickname: string;
  creator_avatar_url?: string;
  privacy_level_options: string[];
  comment_disabled: boolean;
  duet_disabled: boolean;
  stitch_disabled: boolean;
  max_video_post_duration_sec: number;
  creator_can_post?: boolean;
}

interface TikTokUploadTask {
  sessionId: string;
  uploadUrl: string;
  publishId: string;
  videoSize: number;
  chunkSize: number;
  totalChunkCount: number;
  nextOffset: number;
  expiresAt: number;
  inFlight: boolean;
  complete: boolean;
}

interface TikTokEnvelope<T> {
  data?: T;
  error?: {
    code?: string;
    message?: string;
    log_id?: string;
  };
}

interface TikTokTokenResponse {
  access_token?: string;
  refresh_token?: string;
  open_id?: string;
  scope?: string;
  expires_in?: number;
  refresh_expires_in?: number;
  error?: string;
  error_description?: string;
  log_id?: string;
}

const sessions = new Map<string, TikTokTokens>();
const oauthStates = new Map<string, TikTokOAuthState>();
const uploadTasks = new Map<string, TikTokUploadTask>();

const storedTokensSchema = z.record(
  z.string(),
  z.object({
    accessToken: z.string().min(1),
    refreshToken: z.string().min(1),
    openId: z.string().min(1),
    scopes: z.array(z.string()),
    accessTokenExpiresAt: z.number(),
    refreshTokenExpiresAt: z.number(),
  })
);

const publishInitSchema = z.object({
  title: z.string().max(2200),
  privacyLevel: z.string().min(1).max(64),
  allowComment: z.boolean(),
  allowDuet: z.boolean(),
  allowStitch: z.boolean(),
  consent: z.literal(true),
  commercialContent: z.boolean(),
  promoteOwnBrand: z.boolean(),
  brandedContent: z.boolean(),
  isAigc: z.boolean(),
  musicSoundId: z.string().regex(/^\d+$/).optional(),
  videoSize: z.number().int().positive().max(MAX_VIDEO_BYTES),
  durationSec: z.number().positive().max(600),
});

class TikTokError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
    readonly logId?: string
  ) {
    super(message);
  }
}

let tokenStoreSecret: string | null = null;
let clientAccessToken: { value: string; expiresAt: number; clientKey: string } | null = null;

function getCredentials(): { clientKey: string; clientSecret: string; redirectUri: string } {
  const clientKey = process.env.TIKTOK_CLIENT_KEY?.trim();
  const clientSecret = process.env.TIKTOK_CLIENT_SECRET?.trim();
  const redirectUri = process.env.TIKTOK_REDIRECT_URI?.trim();

  if (!clientKey || !clientSecret || !redirectUri) {
    throw new TikTokError(
      'TikTok posting is not configured. Set TIKTOK_CLIENT_KEY, TIKTOK_CLIENT_SECRET, and TIKTOK_REDIRECT_URI on the server, then restart it.',
      503
    );
  }

  let parsedRedirectUri: URL;
  try {
    parsedRedirectUri = new URL(redirectUri);
  } catch {
    throw new TikTokError('TIKTOK_REDIRECT_URI must be an absolute HTTPS URL.', 503);
  }
  if (parsedRedirectUri.protocol !== 'https:') {
    throw new TikTokError(
      'TikTok requires TIKTOK_REDIRECT_URI to use HTTPS. Use an HTTPS URL or tunnel for local development.',
      503
    );
  }
  if (
    parsedRedirectUri.pathname !== '/api/tiktok/callback' ||
    parsedRedirectUri.search ||
    parsedRedirectUri.hash
  ) {
    throw new TikTokError(
      'TIKTOK_REDIRECT_URI must be the registered HTTPS callback URL ending in /api/tiktok/callback.',
      503
    );
  }

  return { clientKey, clientSecret, redirectUri };
}

function encryptionKey(secret: string): Buffer {
  return scryptSync(secret, 'messaging-video-studio-tiktok-token-store-v1', 32);
}

async function loadTokenStore(secret: string): Promise<void> {
  if (tokenStoreSecret === secret) return;
  sessions.clear();

  let encrypted: string;
  try {
    encrypted = await fs.promises.readFile(TOKEN_STORE_PATH, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      tokenStoreSecret = secret;
      return;
    }
    throw new TikTokError('Could not read the encrypted TikTok token store.', 500);
  }

  try {
    const envelope = JSON.parse(encrypted) as {
      iv?: string;
      authTag?: string;
      ciphertext?: string;
    };
    if (!envelope.iv || !envelope.authTag || !envelope.ciphertext) {
      throw new Error('Invalid encrypted token store.');
    }
    const decipher = createDecipheriv(
      'aes-256-gcm',
      encryptionKey(secret),
      Buffer.from(envelope.iv, 'base64')
    );
    decipher.setAuthTag(Buffer.from(envelope.authTag, 'base64'));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(envelope.ciphertext, 'base64')),
      decipher.final(),
    ]).toString('utf8');
    const parsed = storedTokensSchema.safeParse(JSON.parse(plaintext));
    if (!parsed.success) throw new Error('Invalid stored TikTok token data.');
    for (const [sessionId, tokens] of Object.entries(parsed.data)) {
      sessions.set(sessionId, tokens);
    }
    tokenStoreSecret = secret;
  } catch {
    throw new TikTokError(
      'The saved TikTok connection could not be decrypted. Check that TIKTOK_CLIENT_SECRET has not changed, or disconnect and reconnect TikTok.',
      500
    );
  }
}

async function persistTokenStore(secret: string): Promise<void> {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(secret), iv);
  const plaintext = JSON.stringify(Object.fromEntries(sessions));
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const output = JSON.stringify({
    iv: iv?.toString('base64'),
    authTag: authTag.toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  });
  await fs.promises.mkdir(path.dirname(TOKEN_STORE_PATH), { recursive: true });
  const temporaryPath = `${TOKEN_STORE_PATH}.${randomBytes(8).toString('hex')}.tmp`;
  await fs.promises.writeFile(temporaryPath, output, { mode: 0o600 });
  await fs.promises.rename(temporaryPath, TOKEN_STORE_PATH);
  tokenStoreSecret = secret;
}

function readCookie(req: express.Request, name: string): string | null {
  const cookie = req.headers.cookie
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));
  if (!cookie) return null;
  try {
    return decodeURIComponent(cookie.slice(name.length + 1));
  } catch {
    return null;
  }
}

function setSessionCookie(res: express.Response, req: express.Request, sessionId: string): void {
  res.cookie(SESSION_COOKIE, sessionId, {
    httpOnly: true,
    sameSite: 'lax',
    secure: req.secure,
    path: '/api/tiktok',
    maxAge: SESSION_MAX_AGE_MS,
  });
}

function sessionIdFromRequest(req: express.Request): string | null {
  const sessionId = readCookie(req, SESSION_COOKIE);
  return sessionId && /^[a-f0-9]{64}$/u.test(sessionId) ? sessionId : null;
}

function ensureSession(req: express.Request, res: express.Response): string {
  const existing = sessionIdFromRequest(req);
  if (existing) return existing;
  const sessionId = randomBytes(32).toString('hex');
  setSessionCookie(res, req, sessionId);
  return sessionId;
}

function requireSameOrigin(req: express.Request): void {
  const origin = req.get('origin');
  if (!origin) {
    throw new TikTokError('A same-origin request is required.', 403);
  }
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    throw new TikTokError('A same-origin request is required.', 403);
  }
  if (parsed.host !== req.get('host')) {
    throw new TikTokError('A same-origin request is required.', 403);
  }
}

function sendTikTokError(res: express.Response, error: unknown): void {
  if (error instanceof TikTokError) {
    res.status(error.statusCode).json({
      error: error.message,
      ...(error.logId ? { logId: error.logId } : {}),
    });
    return;
  }
  const message = error instanceof Error ? error.message : 'TikTok request failed.';
  console.error('TikTok API request failed.', error);
  res.status(502).json({ error: message });
}

async function ensureTokenStore(): Promise<{ clientKey: string; clientSecret: string; redirectUri: string }> {
  const credentials = getCredentials();
  await loadTokenStore(credentials.clientSecret);
  return credentials;
}

async function getConnectedTokens(sessionId: string): Promise<TikTokTokens> {
  const credentials = await ensureTokenStore();
  const tokens = sessions.get(sessionId);
  if (!tokens) {
    throw new TikTokError('Connect a TikTok account before posting.', 401);
  }
  if (!tokens.scopes.includes('video.publish')) {
    throw new TikTokError(
      'The connected TikTok account has not granted video.publish. Disconnect and reconnect with the required permission.',
      403
    );
  }
  if (tokens.accessTokenExpiresAt > Date.now() + 30_000) return tokens;
  if (tokens.refreshTokenExpiresAt <= Date.now()) {
    sessions.delete(sessionId);
    await persistTokenStore(credentials.clientSecret);
    throw new TikTokError('The TikTok authorization expired. Connect your account again.', 401);
  }

  const body = new URLSearchParams({
    client_key: credentials.clientKey,
    client_secret: credentials.clientSecret,
    grant_type: 'refresh_token',
    refresh_token: tokens.refreshToken,
  });
  const response = await fetch(`${TIKTOK_API_BASE}/v2/oauth/token/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const refreshed = (await response.json().catch(() => ({}))) as TikTokTokenResponse;
  if (!response.ok || !refreshed.access_token || !refreshed.refresh_token) {
    sessions.delete(sessionId);
    await persistTokenStore(credentials.clientSecret);
    throw new TikTokError(
      refreshed.error_description || refreshed.error || 'Could not refresh the TikTok authorization.',
      response.status || 502,
      refreshed.log_id
    );
  }

  const nextTokens: TikTokTokens = {
    accessToken: refreshed.access_token,
    refreshToken: refreshed.refresh_token,
    openId: refreshed.open_id || tokens.openId,
    scopes: (refreshed.scope || tokens.scopes.join(',')).split(',').map((scope) => scope.trim()),
    accessTokenExpiresAt: Date.now() + (refreshed.expires_in ?? 0) * 1000,
    refreshTokenExpiresAt:
      Date.now() + (refreshed.refresh_expires_in ?? 0) * 1000,
  };
  sessions.set(sessionId, nextTokens);
  await persistTokenStore(credentials.clientSecret);
  return nextTokens;
}

async function tiktokApiData<T>(
  route: string,
  accessToken: string,
  init: RequestInit = {}
): Promise<T> {
  const response = await fetch(`${TIKTOK_API_BASE}${route}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
      ...init.headers,
    },
  });
  const payload = (await response.json().catch(() => ({}))) as TikTokEnvelope<T>;
  if (!response.ok || (payload.error && payload.error.code !== 'ok')) {
    throw new TikTokError(
      payload.error?.message || `TikTok API returned HTTP ${response.status}.`,
      response.status || 502,
      payload.error?.log_id
    );
  }
  if (!payload.data) throw new TikTokError('TikTok returned an empty API response.', 502);
  return payload.data;
}

async function getCreatorInfo(accessToken: string): Promise<TikTokCreatorInfo> {
  return tiktokApiData<TikTokCreatorInfo>(
    '/v2/post/publish/creator_info/query/',
    accessToken,
    { method: 'POST', body: '{}' }
  );
}

async function getClientAccessToken(
  clientKey: string,
  clientSecret: string
): Promise<string> {
  if (
    clientAccessToken &&
    clientAccessToken.clientKey === clientKey &&
    clientAccessToken.expiresAt > Date.now() + 60_000
  ) {
    return clientAccessToken.value;
  }
  const body = new URLSearchParams({
    client_key: clientKey,
    client_secret: clientSecret,
    grant_type: 'client_credentials',
  });
  const response = await fetch(`${TIKTOK_API_BASE}/v2/oauth/token/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const payload = (await response.json().catch(() => ({}))) as TikTokTokenResponse;
  if (!response.ok || !payload.access_token) {
    throw new TikTokError(
      payload.error_description || payload.error || 'Could not obtain the TikTok music catalog token.',
      response.status || 502,
      payload.log_id
    );
  }
  clientAccessToken = {
    value: payload.access_token,
    expiresAt: Date.now() + (payload.expires_in ?? 0) * 1000,
    clientKey,
  };
  return clientAccessToken.value;
}

function cleanupExpiredUploads(): void {
  const now = Date.now();
  for (const [publishId, task] of uploadTasks) {
    if (task.expiresAt <= now) uploadTasks.delete(publishId);
  }
}

function oauthReturnUrl(redirectUri: string, result: string): string {
  const appUrl = new URL(redirectUri);
  appUrl.pathname = '/';
  appUrl.search = result;
  appUrl.hash = '';
  return appUrl.toString();
}

function sendOAuthPopupResult(
  res: express.Response,
  redirectUri: string,
  success: boolean,
  error?: string
): void {
  const origin = JSON.stringify(new URL(redirectUri).origin);
  const fallbackUrl = JSON.stringify(
    oauthReturnUrl(
      redirectUri,
      success ? 'tiktok_connected=1' : `tiktok_error=${encodeURIComponent(error ?? 'TikTok sign-in failed.')}`
    )
  );
  const message = JSON.stringify({
    type: 'mvs-tiktok-oauth-result',
    success,
    ...(error ? { error } : {}),
  }).replace(/</gu, '\\u003c');

  res.setHeader('Cache-Control', 'no-store');
  res.type('html').send(`<!doctype html>
<html><head><meta charset="utf-8"><title>TikTok connection</title></head>
<body><p>You can close this window.</p>
<script>
  const message = ${message};
  if (window.opener && !window.opener.closed) {
    window.opener.postMessage(message, ${origin});
    window.close();
  } else {
    window.location.replace(${fallbackUrl});
  }
</script></body></html>`);
}

export function registerTikTokRoutes(app: express.Express): void {
  app.get('/api/tiktok/config', (_req, res) => {
    let configurationError: string | null = null;
    try {
      getCredentials();
    } catch (error) {
      configurationError =
        error instanceof TikTokError
          ? error.message
          : 'TikTok posting is not configured correctly.';
    }
    const configured = configurationError === null;
    res.json({
      configured,
      directPostEnabled: configured,
      requiresHttpsRedirect: true,
      message: configurationError,
    });
  });

  app.get('/api/tiktok/connect', async (req, res) => {
    try {
      const { clientKey, redirectUri } = getCredentials();
      const sessionId = ensureSession(req, res);
      const state = randomBytes(32).toString('hex');
      oauthStates.set(sessionId, { value: state, expiresAt: Date.now() + 10 * 60_000 });
      const authorizeUrl = new URL('https://www.tiktok.com/v2/auth/authorize/');
      authorizeUrl.search = new URLSearchParams({
        client_key: clientKey,
        response_type: 'code',
        scope: 'video.publish',
        redirect_uri: redirectUri,
        state,
      }).toString();
      res.redirect(302, authorizeUrl.toString());
    } catch (error) {
      sendTikTokError(res, error);
    }
  });

  app.get('/api/tiktok/callback', async (req, res) => {
    let redirectUri: string | null = null;
    try {
      const credentials = getCredentials();
      redirectUri = credentials.redirectUri;
      const sessionId = sessionIdFromRequest(req);
      const state = typeof req.query.state === 'string' ? req.query.state : '';
      const pendingState = sessionId ? oauthStates.get(sessionId) : undefined;
      if (
        !sessionId ||
        !pendingState ||
        pendingState.expiresAt < Date.now() ||
        state.length !== pendingState.value.length ||
        !timingSafeEqual(Buffer.from(state), Buffer.from(pendingState.value))
      ) {
        throw new TikTokError('TikTok sign-in expired or could not be verified. Try connecting again.', 400);
      }
      oauthStates.delete(sessionId);

      const oauthError = typeof req.query.error === 'string' ? req.query.error : '';
      if (oauthError) {
        const description =
          typeof req.query.error_description === 'string'
            ? req.query.error_description
            : oauthError;
        sendOAuthPopupResult(res, redirectUri, false, description);
        return;
      }

      const code = typeof req.query.code === 'string' ? req.query.code : '';
      if (!code) throw new TikTokError('TikTok did not return an authorization code.', 400);

      const body = new URLSearchParams({
        client_key: credentials.clientKey,
        client_secret: credentials.clientSecret,
        code,
        grant_type: 'authorization_code',
        redirect_uri: credentials.redirectUri,
      });
      const response = await fetch(`${TIKTOK_API_BASE}/v2/oauth/token/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
      });
      const payload = (await response.json().catch(() => ({}))) as TikTokTokenResponse;
      if (
        !response.ok ||
        !payload.access_token ||
        !payload.refresh_token ||
        !payload.open_id
      ) {
        throw new TikTokError(
          payload.error_description || payload.error || 'TikTok account authorization failed.',
          response.status || 502,
          payload.log_id
        );
      }

      const tokens: TikTokTokens = {
        accessToken: payload.access_token,
        refreshToken: payload.refresh_token,
        openId: payload.open_id,
        scopes: (payload.scope ?? '').split(',').map((scope) => scope.trim()).filter(Boolean),
        accessTokenExpiresAt: Date.now() + (payload.expires_in ?? 0) * 1000,
        refreshTokenExpiresAt: Date.now() + (payload.refresh_expires_in ?? 0) * 1000,
      };
      sessions.set(sessionId, tokens);
      await persistTokenStore(credentials.clientSecret);
      sendOAuthPopupResult(res, redirectUri, true);
    } catch (error) {
      if (redirectUri && error instanceof TikTokError) {
        sendOAuthPopupResult(res, redirectUri, false, error.message);
        return;
      }
      sendTikTokError(res, error);
    }
  });

  app.get('/api/tiktok/status', async (req, res) => {
    const configured = Boolean(
      process.env.TIKTOK_CLIENT_KEY?.trim() &&
        process.env.TIKTOK_CLIENT_SECRET?.trim() &&
        process.env.TIKTOK_REDIRECT_URI?.trim()
    );
    const sessionId = sessionIdFromRequest(req);
    if (!configured || !sessionId) {
      res.json({ configured, connected: false, creatorNickname: null, creatorUsername: null });
      return;
    }
    try {
      await ensureTokenStore();
      const tokens = sessions.get(sessionId);
      res.json({
        configured,
        connected: Boolean(tokens),
        creatorNickname: null,
        creatorUsername: null,
      });
    } catch (error) {
      sendTikTokError(res, error);
    }
  });

  app.post('/api/tiktok/disconnect', async (req, res) => {
    try {
      requireSameOrigin(req);
      const credentials = await ensureTokenStore();
      const sessionId = sessionIdFromRequest(req);
      if (sessionId) {
        const tokens = sessions.get(sessionId);
        if (tokens) {
          const body = new URLSearchParams({
            client_key: credentials.clientKey,
            client_secret: credentials.clientSecret,
            token: tokens.accessToken,
          });
          const response = await fetch(`${TIKTOK_API_BASE}/v2/oauth/revoke/`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body,
          });
          if (!response.ok) {
            throw new TikTokError('TikTok could not revoke the connected account.', response.status);
          }
          sessions.delete(sessionId);
          await persistTokenStore(credentials.clientSecret);
        }
      }
      res.clearCookie(SESSION_COOKIE, {
        httpOnly: true,
        sameSite: 'lax',
        secure: req.secure,
        path: '/api/tiktok',
      });
      res.json({ connected: false });
    } catch (error) {
      sendTikTokError(res, error);
    }
  });

  app.get('/api/tiktok/creator-info', async (req, res) => {
    try {
      const sessionId = sessionIdFromRequest(req);
      if (!sessionId) throw new TikTokError('Connect a TikTok account before posting.', 401);
      const tokens = await getConnectedTokens(sessionId);
      const creatorInfo = await getCreatorInfo(tokens.accessToken);
      res.json({ creatorInfo });
    } catch (error) {
      sendTikTokError(res, error);
    }
  });

  app.get('/api/tiktok/music', async (req, res) => {
    try {
      const credentials = getCredentials();
      const countryCode =
        typeof req.query.country_code === 'string'
          ? req.query.country_code.toUpperCase()
          : 'US';
      const genre = typeof req.query.genre === 'string' ? req.query.genre : 'ALL';
      const dateRange =
        typeof req.query.date_range === 'string' ? req.query.date_range : '7DAY';
      if (!/^(ALL|[A-Z]{2})$/u.test(countryCode)) {
        throw new TikTokError('Choose a valid two-letter country code or ALL.', 400);
      }
      if (!/^[A-Z0-9_&/-]{1,64}$/u.test(genre)) {
        throw new TikTokError('Choose a valid music genre.', 400);
      }
      if (!['1DAY', '7DAY', '30DAY', '90DAY'].includes(dateRange)) {
        throw new TikTokError('Choose a supported music date range.', 400);
      }

      const accessToken = await getClientAccessToken(
        credentials.clientKey,
        credentials.clientSecret
      );
      const url = new URL(`${TIKTOK_API_BASE}/v2/discovery/cml/trending_list/`);
      url.searchParams.set('country_code', countryCode);
      url.searchParams.set('genre', genre);
      url.searchParams.set('date_range', dateRange);
      const response = await fetch(url, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const payload = (await response.json().catch(() => ({}))) as TikTokEnvelope<{
        list?: Array<{
          commercial_music_id: string;
          commercial_music_name: string;
          artist: string;
          thumbnail_url?: string;
          trending_song_clip?: {
            song_clip_id?: string;
            preview_url?: string;
            duration?: number;
          };
          full_duration_song_clip?: {
            song_clip_id?: string;
            preview_url?: string;
            duration?: number;
          };
        }>;
      }>;
      if (!response.ok || (payload.error && payload.error.code !== 'ok')) {
        throw new TikTokError(
          payload.error?.message || `TikTok music catalog returned HTTP ${response.status}.`,
          response.status || 502,
          payload.error?.log_id
        );
      }

      const tracks = (payload.data?.list ?? []).flatMap((track) => {
        const clips = [
          { clip: track.trending_song_clip, type: 'Trending clip' },
          { clip: track.full_duration_song_clip, type: 'Full track' },
        ];
        return clips.flatMap(({ clip, type }) => {
          if (
            !clip?.song_clip_id ||
            clip.song_clip_id === '-1' ||
            !clip.preview_url
          ) {
            return [];
          }
          return [
            {
              id: clip.song_clip_id,
              title: track.commercial_music_name,
              artist: track.artist,
              thumbnailUrl: track.thumbnail_url ?? null,
              previewUrl: clip.preview_url,
              durationSec: clip.duration ?? 0,
              clipType: type,
            },
          ];
        });
      });
      res.json({ tracks });
    } catch (error) {
      sendTikTokError(res, error);
    }
  });

  app.post('/api/tiktok/publish/init', async (req, res) => {
    try {
      requireSameOrigin(req);
      const parsed = publishInitSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new TikTokError(
          parsed.error.issues[0]?.message ?? 'Invalid TikTok post details.',
          400
        );
      }
      const sessionId = sessionIdFromRequest(req);
      if (!sessionId) throw new TikTokError('Connect a TikTok account before posting.', 401);
      const tokens = await getConnectedTokens(sessionId);
      const creatorInfo = await getCreatorInfo(tokens.accessToken);
      if (creatorInfo.creator_can_post === false) {
        throw new TikTokError('This TikTok account cannot publish right now. Try again later.', 403);
      }
      if (!creatorInfo.privacy_level_options.includes(parsed.data.privacyLevel)) {
        throw new TikTokError('Choose a privacy option currently allowed by this TikTok account.', 400);
      }
      if (parsed.data.durationSec > creatorInfo.max_video_post_duration_sec) {
        throw new TikTokError(
          `This account can post videos up to ${creatorInfo.max_video_post_duration_sec} seconds long.`,
          400
        );
      }
      if (parsed.data.allowComment && creatorInfo.comment_disabled) {
        throw new TikTokError('Comments are disabled in the TikTok account settings. Refresh this form.', 400);
      }
      if (parsed.data.allowDuet && creatorInfo.duet_disabled) {
        throw new TikTokError('Duets are disabled in the TikTok account settings. Refresh this form.', 400);
      }
      if (parsed.data.allowStitch && creatorInfo.stitch_disabled) {
        throw new TikTokError('Stitch is disabled in the TikTok account settings. Refresh this form.', 400);
      }
      if (
        parsed.data.brandedContent &&
        !['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS'].includes(parsed.data.privacyLevel)
      ) {
        throw new TikTokError('Branded content must be public or visible to mutual friends.', 400);
      }
      if (
        parsed.data.commercialContent &&
        !parsed.data.promoteOwnBrand &&
        !parsed.data.brandedContent
      ) {
        throw new TikTokError('Choose which brand relationship applies to this post.', 400);
      }
      if (
        !parsed.data.commercialContent &&
        (parsed.data.promoteOwnBrand || parsed.data.brandedContent)
      ) {
        throw new TikTokError('Enable commercial content disclosure before selecting a brand type.', 400);
      }

      const chunkSize =
        parsed.data.videoSize <= MAX_UPLOAD_CHUNK_BYTES
          ? parsed.data.videoSize
          : LARGE_UPLOAD_CHUNK_BYTES;
      const totalChunkCount = Math.floor(parsed.data.videoSize / chunkSize);
      if (totalChunkCount < 1 || totalChunkCount > 1000) {
        throw new TikTokError('This video cannot be uploaded using TikTok chunk limits.', 400);
      }

      const postInfo: Record<string, unknown> = {
        title: parsed.data.title,
        privacy_level: parsed.data.privacyLevel,
        disable_comment: !parsed.data.allowComment || creatorInfo.comment_disabled,
        disable_duet: !parsed.data.allowDuet || creatorInfo.duet_disabled,
        disable_stitch: !parsed.data.allowStitch || creatorInfo.stitch_disabled,
        brand_content_toggle: parsed.data.brandedContent,
        brand_organic_toggle: parsed.data.promoteOwnBrand,
        is_aigc: parsed.data.isAigc,
        ...(parsed.data.musicSoundId
          ? { music_sound_info: { music_sound_id: parsed.data.musicSoundId } }
          : {}),
      };
      const initData = await tiktokApiData<{
        publish_id: string;
        upload_url: string;
      }>('/v2/post/publish/video/init/', tokens.accessToken, {
        method: 'POST',
        body: JSON.stringify({
          post_info: postInfo,
          source_info: {
            source: 'FILE_UPLOAD',
            video_size: parsed.data.videoSize,
            chunk_size: chunkSize,
            total_chunk_count: totalChunkCount,
          },
        }),
      });
      const uploadUrl = new URL(initData.upload_url);
      if (
        uploadUrl.protocol !== 'https:' ||
        uploadUrl.hostname !== 'open-upload.tiktokapis.com'
      ) {
        throw new TikTokError('TikTok returned an invalid video upload URL.', 502);
      }
      cleanupExpiredUploads();
      uploadTasks.set(initData.publish_id, {
        sessionId,
        uploadUrl: uploadUrl.toString(),
        publishId: initData.publish_id,
        videoSize: parsed.data.videoSize,
        chunkSize,
        totalChunkCount,
        nextOffset: 0,
        expiresAt: Date.now() + 60 * 60 * 1000,
        inFlight: false,
        complete: false,
      });
      res.json({
        publishId: initData.publish_id,
        chunkSize,
        totalChunkCount,
      });
    } catch (error) {
      sendTikTokError(res, error);
    }
  });

  app.put(
    '/api/tiktok/publish/:publishId/chunk',
    express.raw({ type: 'video/mp4', limit: '64mb' }),
    async (req, res) => {
      try {
        requireSameOrigin(req);
        const sessionId = sessionIdFromRequest(req);
        if (!sessionId) throw new TikTokError('TikTok connection expired. Reconnect and retry.', 401);
        const task = uploadTasks.get(req.params.publishId);
        if (!task || task.sessionId !== sessionId) {
          throw new TikTokError('This TikTok upload is missing or expired. Start the post again.', 404);
        }
        if (task.expiresAt <= Date.now()) {
          uploadTasks.delete(task.publishId);
          throw new TikTokError('The TikTok upload expired. Start the post again.', 410);
        }
        if (task.inFlight || task.complete) {
          throw new TikTokError('A TikTok video chunk is already uploading or the upload is complete.', 409);
        }
        if (!Buffer.isBuffer(req.body)) {
          throw new TikTokError('Expected an MP4 video chunk.', 400);
        }

        const contentRange = req.get('content-range') ?? '';
        const rangeMatch = /^bytes (\d+)-(\d+)\/(\d+)$/u.exec(contentRange);
        if (!rangeMatch) throw new TikTokError('Invalid video chunk range.', 400);
        const start = Number(rangeMatch[1]);
        const end = Number(rangeMatch[2]);
        const total = Number(rangeMatch[3]);
        const chunkIndex = Math.floor(task.nextOffset / task.chunkSize);
        const expectedChunkSize =
          chunkIndex === task.totalChunkCount - 1
            ? task.videoSize - task.nextOffset
            : task.chunkSize;
        if (
          start !== task.nextOffset ||
          total !== task.videoSize ||
          end < start ||
          end - start + 1 !== req.body.length ||
          req.body.length !== expectedChunkSize
        ) {
          throw new TikTokError('Video chunks must be uploaded in order with the expected size.', 400);
        }

        task.inFlight = true;
        try {
          const uploadBody = new Uint8Array(req.body.length);
          uploadBody.set(req.body);
          const upstream = await fetch(task.uploadUrl, {
            method: 'PUT',
            headers: {
              'Content-Type': 'video/mp4',
              'Content-Length': String(req.body.length),
              'Content-Range': contentRange,
            },
            body: uploadBody,
          });
          if (upstream.status !== 206 && upstream.status !== 201) {
            const details = await upstream.text().catch(() => '');
            throw new TikTokError(
              details || `TikTok rejected a video chunk (HTTP ${upstream.status}).`,
              upstream.status
            );
          }
          task.nextOffset += req.body.length;
          task.complete = upstream.status === 201;
          res.json({
            uploadedBytes: task.nextOffset,
            totalBytes: task.videoSize,
            complete: task.complete,
          });
        } finally {
          task.inFlight = false;
        }
      } catch (error) {
        sendTikTokError(res, error);
      }
    }
  );

  app.get('/api/tiktok/publish/:publishId/status', async (req, res) => {
    try {
      const sessionId = sessionIdFromRequest(req);
      const task = uploadTasks.get(req.params.publishId);
      if (!sessionId || !task || task.sessionId !== sessionId || !task.complete) {
        throw new TikTokError('This TikTok post is missing or its upload is not complete.', 404);
      }
      const tokens = await getConnectedTokens(sessionId);
      const data = await tiktokApiData<{
        status: string;
        fail_reason?: string;
        publicly_available_post_id?: number[];
      }>('/v2/post/publish/status/fetch/', tokens.accessToken, {
        method: 'POST',
        body: JSON.stringify({ publish_id: task.publishId }),
      });
      res.json(data);
    } catch (error) {
      sendTikTokError(res, error);
    }
  });
}
