// server.ts
import express2 from "express";
import fs2 from "fs";
import path2 from "path";
import { fileURLToPath as fileURLToPath2 } from "url";
import { config as loadEnv } from "dotenv";
import { z as z2 } from "zod";

// accountServer.ts
import { createClient } from "@supabase/supabase-js";
var STORAGE_BUCKETS = ["media", "voice-clips", "thumbnails"];
var STORAGE_PAGE_SIZE = 1e3;
var STORAGE_DELETE_BATCH_SIZE = 100;
var AccountRouteError = class extends Error {
  constructor(message, statusCode) {
    super(message);
    this.statusCode = statusCode;
  }
};
function readAccountEnvironment() {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "").trim();
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || "").trim();
  if (!url || !anonKey) {
    throw new AccountRouteError(
      "Account deletion is not configured. Contact sentcut.support@gmail.com for help.",
      503
    );
  }
  return { url, anonKey };
}
function readServiceRoleKey() {
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!serviceRoleKey) {
    throw new AccountRouteError(
      "Account deletion is not configured. Contact sentcut.support@gmail.com for help.",
      503
    );
  }
  return serviceRoleKey;
}
function requireSameOrigin(req) {
  const origin = req.get("origin");
  let parsedOrigin;
  try {
    if (!origin) throw new Error("Origin is missing.");
    parsedOrigin = new URL(origin);
  } catch {
    throw new AccountRouteError("A same-origin request is required.", 403);
  }
  if (parsedOrigin.origin !== `${req.protocol}://${req.get("host")}`) {
    throw new AccountRouteError("A same-origin request is required.", 403);
  }
}
async function getAuthenticatedUserId(req, url, anonKey) {
  const authorization = req.get("authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) {
    throw new AccountRouteError("Sign in again before deleting your account.", 401);
  }
  const token = authorization.slice("Bearer ".length).trim();
  if (!token || token.includes(" ")) {
    throw new AccountRouteError("Sign in again before deleting your account.", 401);
  }
  const response = await fetch(`${url.replace(/\/$/u, "")}/auth/v1/user`, {
    headers: { Authorization: `Bearer ${token}`, apikey: anonKey }
  });
  if (!response.ok) {
    throw new AccountRouteError("Your sign-in expired. Sign in again and retry.", 401);
  }
  const user = await response.json();
  if (!user.id || !/^[0-9a-f-]{36}$/iu.test(user.id)) {
    throw new AccountRouteError("Could not verify the signed-in account.", 401);
  }
  return user.id;
}
async function listStorageFiles(storage, bucket, folder, depth = 0) {
  if (depth > 12) {
    throw new Error("Account storage contains an unexpectedly deep folder tree.");
  }
  const files = [];
  for (let offset = 0; ; offset += STORAGE_PAGE_SIZE) {
    const { data, error } = await storage.from(bucket).list(folder, {
      limit: STORAGE_PAGE_SIZE,
      offset
    });
    if (error) throw new Error(`Could not list account files in storage bucket "${bucket}".`);
    if (!data?.length) break;
    for (const entry of data) {
      const path3 = `${folder}/${entry.name}`;
      if (entry.id) {
        files.push(path3);
      } else {
        files.push(...await listStorageFiles(storage, bucket, path3, depth + 1));
      }
    }
    if (data.length < STORAGE_PAGE_SIZE) break;
  }
  return files;
}
async function removeAccountStorage(storage, userId) {
  for (const bucket of STORAGE_BUCKETS) {
    const files = await listStorageFiles(storage, bucket, userId);
    for (let start = 0; start < files.length; start += STORAGE_DELETE_BATCH_SIZE) {
      const { error } = await storage.from(bucket).remove(files.slice(start, start + STORAGE_DELETE_BATCH_SIZE));
      if (error) {
        throw new Error(`Could not remove account files from storage bucket "${bucket}".`);
      }
    }
  }
}
function registerAccountRoutes(app) {
  app.post("/api/account/delete", async (req, res) => {
    try {
      requireSameOrigin(req);
      const { url, anonKey } = readAccountEnvironment();
      const userId = await getAuthenticatedUserId(req, url, anonKey);
      const serviceRoleKey = readServiceRoleKey();
      const adminClient = createClient(url, serviceRoleKey, {
        auth: { autoRefreshToken: false, persistSession: false }
      });
      await removeAccountStorage(adminClient.storage, userId);
      const { error } = await adminClient.auth.admin.deleteUser(userId);
      if (error) throw new Error("Could not delete the account and its associated records.");
      res.json({ deleted: true });
    } catch (error) {
      if (error instanceof AccountRouteError) {
        res.status(error.statusCode).json({ error: error.message });
        return;
      }
      console.error("Account deletion failed.", error);
      res.status(500).json({
        error: error instanceof Error ? error.message : "Could not complete account deletion. Contact sentcut.support@gmail.com."
      });
    }
  });
}

// tiktokServer.ts
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scryptSync,
  timingSafeEqual
} from "crypto";
import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { z } from "zod";
var __filename = fileURLToPath(import.meta.url);
var __dirname = path.dirname(__filename);
var TOKEN_STORE_PATH = path.join(__dirname, ".local-data", "tiktok-tokens.enc");
var SESSION_COOKIE = "mvs_tiktok_session";
var SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1e3;
var TIKTOK_API_BASE = "https://open.tiktokapis.com";
var MAX_VIDEO_BYTES = 4 * 1024 * 1024 * 1024;
var MAX_UPLOAD_CHUNK_BYTES = 64e6;
var LARGE_UPLOAD_CHUNK_BYTES = 32e6;
var sessions = /* @__PURE__ */ new Map();
var oauthStates = /* @__PURE__ */ new Map();
var uploadTasks = /* @__PURE__ */ new Map();
var storedTokensSchema = z.record(
  z.string(),
  z.object({
    accessToken: z.string().min(1),
    refreshToken: z.string().min(1),
    openId: z.string().min(1),
    scopes: z.array(z.string()),
    accessTokenExpiresAt: z.number(),
    refreshTokenExpiresAt: z.number()
  })
);
var publishInitSchema = z.object({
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
  durationSec: z.number().positive().max(600)
});
var TikTokError = class extends Error {
  constructor(message, statusCode, logId) {
    super(message);
    this.statusCode = statusCode;
    this.logId = logId;
  }
};
var tokenStoreSecret = null;
var clientAccessToken = null;
function getCredentials() {
  const clientKey = process.env.TIKTOK_CLIENT_KEY?.trim();
  const clientSecret = process.env.TIKTOK_CLIENT_SECRET?.trim();
  const redirectUri = process.env.TIKTOK_REDIRECT_URI?.trim();
  if (!clientKey || !clientSecret || !redirectUri) {
    throw new TikTokError(
      "TikTok posting is not configured. Set TIKTOK_CLIENT_KEY, TIKTOK_CLIENT_SECRET, and TIKTOK_REDIRECT_URI on the server, then restart it.",
      503
    );
  }
  let parsedRedirectUri;
  try {
    parsedRedirectUri = new URL(redirectUri);
  } catch {
    throw new TikTokError("TIKTOK_REDIRECT_URI must be an absolute HTTPS URL.", 503);
  }
  if (parsedRedirectUri.protocol !== "https:") {
    throw new TikTokError(
      "TikTok requires TIKTOK_REDIRECT_URI to use HTTPS. Use an HTTPS URL or tunnel for local development.",
      503
    );
  }
  if (parsedRedirectUri.pathname !== "/api/tiktok/callback" || parsedRedirectUri.search || parsedRedirectUri.hash) {
    throw new TikTokError(
      "TIKTOK_REDIRECT_URI must be the registered HTTPS callback URL ending in /api/tiktok/callback.",
      503
    );
  }
  return { clientKey, clientSecret, redirectUri };
}
function encryptionKey(secret) {
  return scryptSync(secret, "messaging-video-studio-tiktok-token-store-v1", 32);
}
async function loadTokenStore(secret) {
  if (tokenStoreSecret === secret) return;
  sessions.clear();
  let encrypted;
  try {
    encrypted = await fs.promises.readFile(TOKEN_STORE_PATH, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") {
      tokenStoreSecret = secret;
      return;
    }
    throw new TikTokError("Could not read the encrypted TikTok token store.", 500);
  }
  try {
    const envelope = JSON.parse(encrypted);
    if (!envelope.iv || !envelope.authTag || !envelope.ciphertext) {
      throw new Error("Invalid encrypted token store.");
    }
    const decipher = createDecipheriv(
      "aes-256-gcm",
      encryptionKey(secret),
      Buffer.from(envelope.iv, "base64")
    );
    decipher.setAuthTag(Buffer.from(envelope.authTag, "base64"));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(envelope.ciphertext, "base64")),
      decipher.final()
    ]).toString("utf8");
    const parsed = storedTokensSchema.safeParse(JSON.parse(plaintext));
    if (!parsed.success) throw new Error("Invalid stored TikTok token data.");
    for (const [sessionId, tokens] of Object.entries(parsed.data)) {
      sessions.set(sessionId, tokens);
    }
    tokenStoreSecret = secret;
  } catch {
    throw new TikTokError(
      "The saved TikTok connection could not be decrypted. Check that TIKTOK_CLIENT_SECRET has not changed, or disconnect and reconnect TikTok.",
      500
    );
  }
}
async function persistTokenStore(secret) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(secret), iv);
  const plaintext = JSON.stringify(Object.fromEntries(sessions));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const output = JSON.stringify({
    iv: iv?.toString("base64"),
    authTag: authTag.toString("base64"),
    ciphertext: ciphertext.toString("base64")
  });
  await fs.promises.mkdir(path.dirname(TOKEN_STORE_PATH), { recursive: true });
  const temporaryPath = `${TOKEN_STORE_PATH}.${randomBytes(8).toString("hex")}.tmp`;
  await fs.promises.writeFile(temporaryPath, output, { mode: 384 });
  await fs.promises.rename(temporaryPath, TOKEN_STORE_PATH);
  tokenStoreSecret = secret;
}
function readCookie(req, name) {
  const cookie = req.headers.cookie?.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  if (!cookie) return null;
  try {
    return decodeURIComponent(cookie.slice(name.length + 1));
  } catch {
    return null;
  }
}
function setSessionCookie(res, req, sessionId) {
  res.cookie(SESSION_COOKIE, sessionId, {
    httpOnly: true,
    sameSite: "lax",
    secure: req.secure,
    path: "/api/tiktok",
    maxAge: SESSION_MAX_AGE_MS
  });
}
function sessionIdFromRequest(req) {
  const sessionId = readCookie(req, SESSION_COOKIE);
  return sessionId && /^[a-f0-9]{64}$/u.test(sessionId) ? sessionId : null;
}
function ensureSession(req, res) {
  const existing = sessionIdFromRequest(req);
  if (existing) return existing;
  const sessionId = randomBytes(32).toString("hex");
  setSessionCookie(res, req, sessionId);
  return sessionId;
}
function requireSameOrigin2(req) {
  const origin = req.get("origin");
  if (!origin) {
    throw new TikTokError("A same-origin request is required.", 403);
  }
  let parsed;
  try {
    parsed = new URL(origin);
  } catch {
    throw new TikTokError("A same-origin request is required.", 403);
  }
  if (parsed.host !== req.get("host")) {
    throw new TikTokError("A same-origin request is required.", 403);
  }
}
function sendTikTokError(res, error) {
  if (error instanceof TikTokError) {
    res.status(error.statusCode).json({
      error: error.message,
      ...error.logId ? { logId: error.logId } : {}
    });
    return;
  }
  const message = error instanceof Error ? error.message : "TikTok request failed.";
  console.error("TikTok API request failed.", error);
  res.status(502).json({ error: message });
}
async function ensureTokenStore() {
  const credentials = getCredentials();
  await loadTokenStore(credentials.clientSecret);
  return credentials;
}
async function getConnectedTokens(sessionId) {
  const credentials = await ensureTokenStore();
  const tokens = sessions.get(sessionId);
  if (!tokens) {
    throw new TikTokError("Connect a TikTok account before posting.", 401);
  }
  if (!tokens.scopes.includes("video.publish")) {
    throw new TikTokError(
      "The connected TikTok account has not granted video.publish. Disconnect and reconnect with the required permission.",
      403
    );
  }
  if (tokens.accessTokenExpiresAt > Date.now() + 3e4) return tokens;
  if (tokens.refreshTokenExpiresAt <= Date.now()) {
    sessions.delete(sessionId);
    await persistTokenStore(credentials.clientSecret);
    throw new TikTokError("The TikTok authorization expired. Connect your account again.", 401);
  }
  const body = new URLSearchParams({
    client_key: credentials.clientKey,
    client_secret: credentials.clientSecret,
    grant_type: "refresh_token",
    refresh_token: tokens.refreshToken
  });
  const response = await fetch(`${TIKTOK_API_BASE}/v2/oauth/token/`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body
  });
  const refreshed = await response.json().catch(() => ({}));
  if (!response.ok || !refreshed.access_token || !refreshed.refresh_token) {
    sessions.delete(sessionId);
    await persistTokenStore(credentials.clientSecret);
    throw new TikTokError(
      refreshed.error_description || refreshed.error || "Could not refresh the TikTok authorization.",
      response.status || 502,
      refreshed.log_id
    );
  }
  const nextTokens = {
    accessToken: refreshed.access_token,
    refreshToken: refreshed.refresh_token,
    openId: refreshed.open_id || tokens.openId,
    scopes: (refreshed.scope || tokens.scopes.join(",")).split(",").map((scope) => scope.trim()),
    accessTokenExpiresAt: Date.now() + (refreshed.expires_in ?? 0) * 1e3,
    refreshTokenExpiresAt: Date.now() + (refreshed.refresh_expires_in ?? 0) * 1e3
  };
  sessions.set(sessionId, nextTokens);
  await persistTokenStore(credentials.clientSecret);
  return nextTokens;
}
async function tiktokApiData(route, accessToken, init = {}) {
  const response = await fetch(`${TIKTOK_API_BASE}${route}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json; charset=UTF-8",
      ...init.headers
    }
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.error && payload.error.code !== "ok") {
    throw new TikTokError(
      payload.error?.message || `TikTok API returned HTTP ${response.status}.`,
      response.status || 502,
      payload.error?.log_id
    );
  }
  if (!payload.data) throw new TikTokError("TikTok returned an empty API response.", 502);
  return payload.data;
}
async function getCreatorInfo(accessToken) {
  return tiktokApiData(
    "/v2/post/publish/creator_info/query/",
    accessToken,
    { method: "POST", body: "{}" }
  );
}
async function getClientAccessToken(clientKey, clientSecret) {
  if (clientAccessToken && clientAccessToken.clientKey === clientKey && clientAccessToken.expiresAt > Date.now() + 6e4) {
    return clientAccessToken.value;
  }
  const body = new URLSearchParams({
    client_key: clientKey,
    client_secret: clientSecret,
    grant_type: "client_credentials"
  });
  const response = await fetch(`${TIKTOK_API_BASE}/v2/oauth/token/`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.access_token) {
    throw new TikTokError(
      payload.error_description || payload.error || "Could not obtain the TikTok music catalog token.",
      response.status || 502,
      payload.log_id
    );
  }
  clientAccessToken = {
    value: payload.access_token,
    expiresAt: Date.now() + (payload.expires_in ?? 0) * 1e3,
    clientKey
  };
  return clientAccessToken.value;
}
function cleanupExpiredUploads() {
  const now = Date.now();
  for (const [publishId, task] of uploadTasks) {
    if (task.expiresAt <= now) uploadTasks.delete(publishId);
  }
}
function oauthReturnUrl(redirectUri, result) {
  const appUrl = new URL(redirectUri);
  appUrl.pathname = "/";
  appUrl.search = result;
  appUrl.hash = "";
  return appUrl.toString();
}
function sendOAuthPopupResult(res, redirectUri, success, error) {
  const origin = JSON.stringify(new URL(redirectUri).origin);
  const fallbackUrl = JSON.stringify(
    oauthReturnUrl(
      redirectUri,
      success ? "tiktok_connected=1" : `tiktok_error=${encodeURIComponent(error ?? "TikTok sign-in failed.")}`
    )
  );
  const message = JSON.stringify({
    type: "mvs-tiktok-oauth-result",
    success,
    ...error ? { error } : {}
  }).replace(/</gu, "\\u003c");
  res.setHeader("Cache-Control", "no-store");
  res.type("html").send(`<!doctype html>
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
function registerTikTokRoutes(app) {
  app.get("/api/tiktok/config", (_req, res) => {
    let configurationError = null;
    try {
      getCredentials();
    } catch (error) {
      configurationError = error instanceof TikTokError ? error.message : "TikTok posting is not configured correctly.";
    }
    const configured = configurationError === null;
    res.json({
      configured,
      directPostEnabled: configured,
      requiresHttpsRedirect: true,
      message: configurationError
    });
  });
  app.get("/api/tiktok/connect", async (req, res) => {
    try {
      const { clientKey, redirectUri } = getCredentials();
      const sessionId = ensureSession(req, res);
      const state = randomBytes(32).toString("hex");
      oauthStates.set(sessionId, { value: state, expiresAt: Date.now() + 10 * 6e4 });
      const authorizeUrl = new URL("https://www.tiktok.com/v2/auth/authorize/");
      authorizeUrl.search = new URLSearchParams({
        client_key: clientKey,
        response_type: "code",
        scope: "video.publish",
        redirect_uri: redirectUri,
        state
      }).toString();
      res.redirect(302, authorizeUrl.toString());
    } catch (error) {
      sendTikTokError(res, error);
    }
  });
  app.get("/api/tiktok/callback", async (req, res) => {
    let redirectUri = null;
    try {
      const credentials = getCredentials();
      redirectUri = credentials.redirectUri;
      const sessionId = sessionIdFromRequest(req);
      const state = typeof req.query.state === "string" ? req.query.state : "";
      const pendingState = sessionId ? oauthStates.get(sessionId) : void 0;
      if (!sessionId || !pendingState || pendingState.expiresAt < Date.now() || state.length !== pendingState.value.length || !timingSafeEqual(Buffer.from(state), Buffer.from(pendingState.value))) {
        throw new TikTokError("TikTok sign-in expired or could not be verified. Try connecting again.", 400);
      }
      oauthStates.delete(sessionId);
      const oauthError = typeof req.query.error === "string" ? req.query.error : "";
      if (oauthError) {
        const description = typeof req.query.error_description === "string" ? req.query.error_description : oauthError;
        sendOAuthPopupResult(res, redirectUri, false, description);
        return;
      }
      const code = typeof req.query.code === "string" ? req.query.code : "";
      if (!code) throw new TikTokError("TikTok did not return an authorization code.", 400);
      const body = new URLSearchParams({
        client_key: credentials.clientKey,
        client_secret: credentials.clientSecret,
        code,
        grant_type: "authorization_code",
        redirect_uri: credentials.redirectUri
      });
      const response = await fetch(`${TIKTOK_API_BASE}/v2/oauth/token/`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.access_token || !payload.refresh_token || !payload.open_id) {
        throw new TikTokError(
          payload.error_description || payload.error || "TikTok account authorization failed.",
          response.status || 502,
          payload.log_id
        );
      }
      const tokens = {
        accessToken: payload.access_token,
        refreshToken: payload.refresh_token,
        openId: payload.open_id,
        scopes: (payload.scope ?? "").split(",").map((scope) => scope.trim()).filter(Boolean),
        accessTokenExpiresAt: Date.now() + (payload.expires_in ?? 0) * 1e3,
        refreshTokenExpiresAt: Date.now() + (payload.refresh_expires_in ?? 0) * 1e3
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
  app.get("/api/tiktok/status", async (req, res) => {
    const configured = Boolean(
      process.env.TIKTOK_CLIENT_KEY?.trim() && process.env.TIKTOK_CLIENT_SECRET?.trim() && process.env.TIKTOK_REDIRECT_URI?.trim()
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
        creatorUsername: null
      });
    } catch (error) {
      sendTikTokError(res, error);
    }
  });
  app.post("/api/tiktok/disconnect", async (req, res) => {
    try {
      requireSameOrigin2(req);
      const credentials = await ensureTokenStore();
      const sessionId = sessionIdFromRequest(req);
      if (sessionId) {
        const tokens = sessions.get(sessionId);
        if (tokens) {
          const body = new URLSearchParams({
            client_key: credentials.clientKey,
            client_secret: credentials.clientSecret,
            token: tokens.accessToken
          });
          const response = await fetch(`${TIKTOK_API_BASE}/v2/oauth/revoke/`, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body
          });
          if (!response.ok) {
            throw new TikTokError("TikTok could not revoke the connected account.", response.status);
          }
          sessions.delete(sessionId);
          await persistTokenStore(credentials.clientSecret);
        }
      }
      res.clearCookie(SESSION_COOKIE, {
        httpOnly: true,
        sameSite: "lax",
        secure: req.secure,
        path: "/api/tiktok"
      });
      res.json({ connected: false });
    } catch (error) {
      sendTikTokError(res, error);
    }
  });
  app.get("/api/tiktok/creator-info", async (req, res) => {
    try {
      const sessionId = sessionIdFromRequest(req);
      if (!sessionId) throw new TikTokError("Connect a TikTok account before posting.", 401);
      const tokens = await getConnectedTokens(sessionId);
      const creatorInfo = await getCreatorInfo(tokens.accessToken);
      res.json({ creatorInfo });
    } catch (error) {
      sendTikTokError(res, error);
    }
  });
  app.get("/api/tiktok/music", async (req, res) => {
    try {
      const credentials = getCredentials();
      const countryCode = typeof req.query.country_code === "string" ? req.query.country_code.toUpperCase() : "US";
      const genre = typeof req.query.genre === "string" ? req.query.genre : "ALL";
      const dateRange = typeof req.query.date_range === "string" ? req.query.date_range : "7DAY";
      if (!/^(ALL|[A-Z]{2})$/u.test(countryCode)) {
        throw new TikTokError("Choose a valid two-letter country code or ALL.", 400);
      }
      if (!/^[A-Z0-9_&/-]{1,64}$/u.test(genre)) {
        throw new TikTokError("Choose a valid music genre.", 400);
      }
      if (!["1DAY", "7DAY", "30DAY", "90DAY"].includes(dateRange)) {
        throw new TikTokError("Choose a supported music date range.", 400);
      }
      const accessToken = await getClientAccessToken(
        credentials.clientKey,
        credentials.clientSecret
      );
      const url = new URL(`${TIKTOK_API_BASE}/v2/discovery/cml/trending_list/`);
      url.searchParams.set("country_code", countryCode);
      url.searchParams.set("genre", genre);
      url.searchParams.set("date_range", dateRange);
      const response = await fetch(url, {
        headers: { Authorization: `Bearer ${accessToken}` }
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.error && payload.error.code !== "ok") {
        throw new TikTokError(
          payload.error?.message || `TikTok music catalog returned HTTP ${response.status}.`,
          response.status || 502,
          payload.error?.log_id
        );
      }
      const tracks = (payload.data?.list ?? []).flatMap((track) => {
        const clips = [
          { clip: track.trending_song_clip, type: "Trending clip" },
          { clip: track.full_duration_song_clip, type: "Full track" }
        ];
        return clips.flatMap(({ clip, type }) => {
          if (!clip?.song_clip_id || clip.song_clip_id === "-1" || !clip.preview_url) {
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
              clipType: type
            }
          ];
        });
      });
      res.json({ tracks });
    } catch (error) {
      sendTikTokError(res, error);
    }
  });
  app.post("/api/tiktok/publish/init", async (req, res) => {
    try {
      requireSameOrigin2(req);
      const parsed = publishInitSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new TikTokError(
          parsed.error.issues[0]?.message ?? "Invalid TikTok post details.",
          400
        );
      }
      const sessionId = sessionIdFromRequest(req);
      if (!sessionId) throw new TikTokError("Connect a TikTok account before posting.", 401);
      const tokens = await getConnectedTokens(sessionId);
      const creatorInfo = await getCreatorInfo(tokens.accessToken);
      if (creatorInfo.creator_can_post === false) {
        throw new TikTokError("This TikTok account cannot publish right now. Try again later.", 403);
      }
      if (!creatorInfo.privacy_level_options.includes(parsed.data.privacyLevel)) {
        throw new TikTokError("Choose a privacy option currently allowed by this TikTok account.", 400);
      }
      if (parsed.data.durationSec > creatorInfo.max_video_post_duration_sec) {
        throw new TikTokError(
          `This account can post videos up to ${creatorInfo.max_video_post_duration_sec} seconds long.`,
          400
        );
      }
      if (parsed.data.allowComment && creatorInfo.comment_disabled) {
        throw new TikTokError("Comments are disabled in the TikTok account settings. Refresh this form.", 400);
      }
      if (parsed.data.allowDuet && creatorInfo.duet_disabled) {
        throw new TikTokError("Duets are disabled in the TikTok account settings. Refresh this form.", 400);
      }
      if (parsed.data.allowStitch && creatorInfo.stitch_disabled) {
        throw new TikTokError("Stitch is disabled in the TikTok account settings. Refresh this form.", 400);
      }
      if (parsed.data.brandedContent && !["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS"].includes(parsed.data.privacyLevel)) {
        throw new TikTokError("Branded content must be public or visible to mutual friends.", 400);
      }
      if (parsed.data.commercialContent && !parsed.data.promoteOwnBrand && !parsed.data.brandedContent) {
        throw new TikTokError("Choose which brand relationship applies to this post.", 400);
      }
      if (!parsed.data.commercialContent && (parsed.data.promoteOwnBrand || parsed.data.brandedContent)) {
        throw new TikTokError("Enable commercial content disclosure before selecting a brand type.", 400);
      }
      const chunkSize = parsed.data.videoSize <= MAX_UPLOAD_CHUNK_BYTES ? parsed.data.videoSize : LARGE_UPLOAD_CHUNK_BYTES;
      const totalChunkCount = Math.floor(parsed.data.videoSize / chunkSize);
      if (totalChunkCount < 1 || totalChunkCount > 1e3) {
        throw new TikTokError("This video cannot be uploaded using TikTok chunk limits.", 400);
      }
      const postInfo = {
        title: parsed.data.title,
        privacy_level: parsed.data.privacyLevel,
        disable_comment: !parsed.data.allowComment || creatorInfo.comment_disabled,
        disable_duet: !parsed.data.allowDuet || creatorInfo.duet_disabled,
        disable_stitch: !parsed.data.allowStitch || creatorInfo.stitch_disabled,
        brand_content_toggle: parsed.data.brandedContent,
        brand_organic_toggle: parsed.data.promoteOwnBrand,
        is_aigc: parsed.data.isAigc,
        ...parsed.data.musicSoundId ? { music_sound_info: { music_sound_id: parsed.data.musicSoundId } } : {}
      };
      const initData = await tiktokApiData("/v2/post/publish/video/init/", tokens.accessToken, {
        method: "POST",
        body: JSON.stringify({
          post_info: postInfo,
          source_info: {
            source: "FILE_UPLOAD",
            video_size: parsed.data.videoSize,
            chunk_size: chunkSize,
            total_chunk_count: totalChunkCount
          }
        })
      });
      const uploadUrl = new URL(initData.upload_url);
      if (uploadUrl.protocol !== "https:" || uploadUrl.hostname !== "open-upload.tiktokapis.com") {
        throw new TikTokError("TikTok returned an invalid video upload URL.", 502);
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
        expiresAt: Date.now() + 60 * 60 * 1e3,
        inFlight: false,
        complete: false
      });
      res.json({
        publishId: initData.publish_id,
        chunkSize,
        totalChunkCount
      });
    } catch (error) {
      sendTikTokError(res, error);
    }
  });
  app.put(
    "/api/tiktok/publish/:publishId/chunk",
    express.raw({ type: "video/mp4", limit: "64mb" }),
    async (req, res) => {
      try {
        requireSameOrigin2(req);
        const sessionId = sessionIdFromRequest(req);
        if (!sessionId) throw new TikTokError("TikTok connection expired. Reconnect and retry.", 401);
        const task = uploadTasks.get(req.params.publishId);
        if (!task || task.sessionId !== sessionId) {
          throw new TikTokError("This TikTok upload is missing or expired. Start the post again.", 404);
        }
        if (task.expiresAt <= Date.now()) {
          uploadTasks.delete(task.publishId);
          throw new TikTokError("The TikTok upload expired. Start the post again.", 410);
        }
        if (task.inFlight || task.complete) {
          throw new TikTokError("A TikTok video chunk is already uploading or the upload is complete.", 409);
        }
        if (!Buffer.isBuffer(req.body)) {
          throw new TikTokError("Expected an MP4 video chunk.", 400);
        }
        const contentRange = req.get("content-range") ?? "";
        const rangeMatch = /^bytes (\d+)-(\d+)\/(\d+)$/u.exec(contentRange);
        if (!rangeMatch) throw new TikTokError("Invalid video chunk range.", 400);
        const start = Number(rangeMatch[1]);
        const end = Number(rangeMatch[2]);
        const total = Number(rangeMatch[3]);
        const chunkIndex = Math.floor(task.nextOffset / task.chunkSize);
        const expectedChunkSize = chunkIndex === task.totalChunkCount - 1 ? task.videoSize - task.nextOffset : task.chunkSize;
        if (start !== task.nextOffset || total !== task.videoSize || end < start || end - start + 1 !== req.body.length || req.body.length !== expectedChunkSize) {
          throw new TikTokError("Video chunks must be uploaded in order with the expected size.", 400);
        }
        task.inFlight = true;
        try {
          const uploadBody = new Uint8Array(req.body.length);
          uploadBody.set(req.body);
          const upstream = await fetch(task.uploadUrl, {
            method: "PUT",
            headers: {
              "Content-Type": "video/mp4",
              "Content-Length": String(req.body.length),
              "Content-Range": contentRange
            },
            body: uploadBody
          });
          if (upstream.status !== 206 && upstream.status !== 201) {
            const details = await upstream.text().catch(() => "");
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
            complete: task.complete
          });
        } finally {
          task.inFlight = false;
        }
      } catch (error) {
        sendTikTokError(res, error);
      }
    }
  );
  app.get("/api/tiktok/publish/:publishId/status", async (req, res) => {
    try {
      const sessionId = sessionIdFromRequest(req);
      const task = uploadTasks.get(req.params.publishId);
      if (!sessionId || !task || task.sessionId !== sessionId || !task.complete) {
        throw new TikTokError("This TikTok post is missing or its upload is not complete.", 404);
      }
      const tokens = await getConnectedTokens(sessionId);
      const data = await tiktokApiData("/v2/post/publish/status/fetch/", tokens.accessToken, {
        method: "POST",
        body: JSON.stringify({ publish_id: task.publishId })
      });
      res.json(data);
    } catch (error) {
      sendTikTokError(res, error);
    }
  });
}

// server.ts
var __filename2 = fileURLToPath2(import.meta.url);
var __dirname2 = path2.dirname(__filename2);
loadEnv({ path: [path2.resolve(__dirname2, ".env.local"), path2.resolve(__dirname2, ".env")] });
var PORT = Number(process.env.PORT) || 3e3;
var IS_PROD = process.env.NODE_ENV === "production";
var ttsBodySchema = z2.object({
  text: z2.string().trim().min(1).max(800),
  voice: z2.string().trim().min(1).max(128).default("Ashley"),
  speed: z2.number().min(0.5).max(1.5).optional(),
  tone: z2.string().trim().max(240).optional()
});
var RATE_LIMIT_WINDOW_MS = 6e4;
var RATE_LIMIT_MAX_REQUESTS = 900;
var PROJECT_RATE_LIMIT_KEY = "inworld-tts-project";
var rateBuckets = /* @__PURE__ */ new Map();
function checkRateLimit(key) {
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
    const retryAfterSec = Math.max(1, Math.ceil((RATE_LIMIT_WINDOW_MS - (now - oldest)) / 1e3));
    rateBuckets.set(key, active);
    return { allowed: false, retryAfterSec };
  }
  active.push(now);
  rateBuckets.set(key, active);
  return { allowed: true, retryAfterSec: 0 };
}
var TtsProviderError = class extends Error {
  constructor(message, statusCode) {
    super(message);
    this.statusCode = statusCode;
  }
};
async function synthesizeWithInworld(params) {
  const text = params.tone ? `[${params.tone.replace(/^\[|\]$/g, "")}] ${params.text}` : params.text;
  if (text.length > 2e3) {
    throw new TtsProviderError("Voice line and tone must fit within 2,000 characters.", 400);
  }
  const response = await fetch("https://api.inworld.ai/tts/v1/voice", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Basic ${params.apiKey}`
    },
    body: JSON.stringify({
      text,
      voiceId: params.voice,
      modelId: "inworld-tts-2",
      language: "en-US",
      deliveryMode: "BALANCED",
      audioConfig: {
        audioEncoding: "WAV",
        sampleRateHertz: 48e3,
        ...typeof params.speed === "number" ? { speakingRate: params.speed } : {}
      }
    })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new TtsProviderError(
      payload.error?.message || payload.message || `Inworld TTS-2 failed (${response.status}).`,
      response.status
    );
  }
  if (!payload.audioContent) {
    throw new TtsProviderError("Inworld TTS-2 returned empty audio.", 502);
  }
  return { audioContent: payload.audioContent, model: payload.usage?.modelId || "inworld-tts-2" };
}
async function resolveCallerKey(req) {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  const authHeader = req.headers.authorization;
  if (supabaseUrl && supabaseKey) {
    if (!authHeader?.startsWith("Bearer ")) {
      return { ok: false, key: "" };
    }
    const token = authHeader.slice("Bearer ".length).trim();
    if (!token) return { ok: false, key: "" };
    try {
      const verifyRes = await fetch(`${supabaseUrl.replace(/\/$/, "")}/auth/v1/user`, {
        headers: {
          Authorization: `Bearer ${token}`,
          apikey: supabaseKey
        }
      });
      if (!verifyRes.ok) {
        return { ok: false, key: "" };
      }
      const userData = await verifyRes.json();
      if (!userData.id) return { ok: false, key: "" };
      return { ok: true, key: `user:${userData.id}` };
    } catch {
      return { ok: false, key: "" };
    }
  }
  const forwarded = req.headers["x-forwarded-for"];
  const ip = (typeof forwarded === "string" ? forwarded.split(",")[0]?.trim() : req.ip) || "unknown";
  return { ok: true, key: `ip:${ip}` };
}
async function startServer() {
  const app = express2();
  app.set("trust proxy", 1);
  app.use(express2.json({ limit: "1mb" }));
  registerAccountRoutes(app);
  registerTikTokRoutes(app);
  app.get("/api/tts/voices", async (req, res) => {
    const caller = await resolveCallerKey(req);
    if (!caller.ok) {
      res.status(401).json({ error: "Invalid or expired session token." });
      return;
    }
    const inworldApiKey = process.env.INWORLD_API_KEY?.trim();
    if (!inworldApiKey) {
      res.status(503).json({
        error: "Inworld TTS-2 is not configured. Set INWORLD_API_KEY in .env.local and restart the server."
      });
      return;
    }
    try {
      const url = new URL("https://api.inworld.ai/voices/v1/voices");
      url.searchParams.set("filter", 'lang_code="en"');
      url.searchParams.set("pageSize", "2000");
      const response = await fetch(url, {
        headers: { Authorization: `Basic ${inworldApiKey}` }
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new TtsProviderError(
          payload.error?.message || payload.message || `Could not load Inworld voices (${response.status}).`,
          response.status
        );
      }
      res.json({
        voices: (payload.voices ?? []).filter((voice) => typeof voice.voiceId === "string" && voice.voiceId.length > 0).map((voice) => ({
          voiceId: voice.voiceId,
          displayName: voice.displayName,
          description: voice.description,
          languageCode: voice.languageCode
        }))
      });
    } catch (err) {
      if (err instanceof TtsProviderError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      const message = err instanceof Error ? err.message : "Could not load Inworld voices.";
      res.status(502).json({ error: message });
    }
  });
  app.post("/api/tts", async (req, res) => {
    const caller = await resolveCallerKey(req);
    if (!caller.ok) {
      res.status(401).json({ error: "Invalid or expired session token." });
      return;
    }
    const parsed = ttsBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? "Invalid voice generation request."
      });
      return;
    }
    const inworldApiKey = process.env.INWORLD_API_KEY?.trim();
    if (!inworldApiKey) {
      res.status(503).json({
        error: "Inworld TTS-2 is not configured. Set INWORLD_API_KEY in .env.local and restart the server."
      });
      return;
    }
    const rate = checkRateLimit(caller.key);
    const projectRate = rate.allowed ? checkRateLimit(PROJECT_RATE_LIMIT_KEY) : { allowed: true, retryAfterSec: 0 };
    const limitedRate = !rate.allowed ? rate : !projectRate.allowed ? projectRate : null;
    if (limitedRate) {
      res.setHeader("Retry-After", String(limitedRate.retryAfterSec));
      res.status(429).json({
        error: `Inworld TTS rate limit reached. Retry in ${limitedRate.retryAfterSec}s.`,
        retryAfterSec: limitedRate.retryAfterSec
      });
      return;
    }
    try {
      const audio = await synthesizeWithInworld({
        apiKey: inworldApiKey,
        text: parsed.data.text,
        voice: parsed.data.voice,
        speed: parsed.data.speed,
        tone: parsed.data.tone
      });
      res.json({
        audioBase64: audio.audioContent,
        mimeType: "audio/wav",
        model: audio.model
      });
    } catch (err) {
      if (err instanceof TtsProviderError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      const message = err instanceof Error ? err.message : "Voice generation failed.";
      res.status(502).json({ error: message });
    }
  });
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API route not found." });
  });
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path2.resolve(__dirname2, "dist");
    if (fs2.existsSync(distDir)) {
      app.use(express2.static(distDir));
      app.get("*", (_req, res) => {
        res.sendFile(path2.join(distDir, "index.html"));
      });
    }
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}
void startServer();
