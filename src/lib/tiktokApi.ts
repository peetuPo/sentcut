import { apiUrl } from './paths.ts';

export interface TikTokIntegrationStatus {
  configured: boolean;
  connected: boolean;
  creatorNickname: string | null;
  creatorUsername: string | null;
}

export interface TikTokSetupInfo {
  configured: boolean;
  directPostEnabled: boolean;
  requiresHttpsRedirect: boolean;
  message: string | null;
}

export interface TikTokCreatorInfo {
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

export interface TikTokMusicTrack {
  id: string;
  title: string;
  artist: string;
  thumbnailUrl: string | null;
  previewUrl: string;
  durationSec: number;
  clipType: 'Trending clip' | 'Full track';
}

export interface TikTokPublishInput {
  title: string;
  privacyLevel: string;
  allowComment: boolean;
  allowDuet: boolean;
  allowStitch: boolean;
  consent: true;
  commercialContent: boolean;
  promoteOwnBrand: boolean;
  brandedContent: boolean;
  isAigc: boolean;
  musicSoundId?: string;
  videoSize: number;
  durationSec: number;
}

export interface TikTokPublishInit {
  publishId: string;
  chunkSize: number;
  totalChunkCount: number;
}

export interface TikTokPostStatus {
  status: 'PROCESSING_UPLOAD' | 'PUBLISH_COMPLETE' | 'FAILED' | string;
  fail_reason?: string;
  publicly_available_post_id?: number[];
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(apiUrl(url), {
    credentials: 'same-origin',
    ...init,
  });
  const payload = (await response.json().catch(() => ({}))) as {
    error?: string;
  } & T;
  if (!response.ok) {
    throw new Error(payload.error || `TikTok request failed (${response.status}).`);
  }
  return payload;
}

export function getTikTokStatus(): Promise<TikTokIntegrationStatus> {
  return requestJson('/api/tiktok/status');
}

export function getTikTokConfig(): Promise<TikTokSetupInfo> {
  return requestJson('/api/tiktok/config');
}

export function disconnectTikTok(): Promise<{ connected: false }> {
  return requestJson('/api/tiktok/disconnect', { method: 'POST' });
}

export function getTikTokCreatorInfo(): Promise<{ creatorInfo: TikTokCreatorInfo }> {
  return requestJson('/api/tiktok/creator-info');
}

export function getTikTokMusic(
  countryCode: string,
  genre: string
): Promise<{ tracks: TikTokMusicTrack[] }> {
  const query = new URLSearchParams({
    country_code: countryCode,
    genre,
    date_range: '7DAY',
  });
  return requestJson(`/api/tiktok/music?${query.toString()}`);
}

export function initializeTikTokPost(
  input: TikTokPublishInput,
  signal?: AbortSignal
): Promise<TikTokPublishInit> {
  return requestJson('/api/tiktok/publish/init', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    signal,
  });
}

export function uploadTikTokChunk(
  publishId: string,
  chunk: Blob,
  contentRange: string,
  signal?: AbortSignal
): Promise<{ uploadedBytes: number; totalBytes: number; complete: boolean }> {
  return requestJson(`/api/tiktok/publish/${encodeURIComponent(publishId)}/chunk`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'video/mp4',
      'Content-Range': contentRange,
    },
    body: chunk,
    signal,
  });
}

export function getTikTokPostStatus(publishId: string): Promise<TikTokPostStatus> {
  return requestJson(`/api/tiktok/publish/${encodeURIComponent(publishId)}/status`);
}
