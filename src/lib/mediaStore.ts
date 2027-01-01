import { MEDIA_MAX_FILE_BYTES } from '../config/app.ts';
import type { MediaItem, MediaKind } from '../types/media.ts';
import { supabase } from './supabase.ts';

const DB_NAME = 'mvs-media-db';
const DB_VERSION = 1;
const STORE_META = 'media_meta';
const STORE_BLOBS = 'media_blobs';

function openLocalDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_META)) {
        const meta = db.createObjectStore(STORE_META, { keyPath: 'id' });
        meta.createIndex('user_id', 'user_id', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_BLOBS)) {
        db.createObjectStore(STORE_BLOBS);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open local media storage.'));
  });
}

function makeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `media_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatDurationMs(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '—';
  const totalSec = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function getAcceptForKind(kind: MediaKind): string {
  switch (kind) {
    case 'background':
      return 'video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov,.m4v';
    case 'image':
      return 'image/png,image/jpeg,image/webp,image/gif,.png,.jpg,.jpeg,.webp,.gif';
    case 'music':
    case 'sfx':
    case 'voice':
      return 'audio/*,.mp3,.wav,.m4a,.ogg,.aac,.flac,.webm,.opus';
  }
}

interface ExtractedMetadata {
  duration_ms: number | null;
  width: number | null;
  height: number | null;
  thumbnail_data_url: string | null;
}

async function extractMediaMetadata(file: File, kind: MediaKind): Promise<ExtractedMetadata> {
  const objectUrl = URL.createObjectURL(file);
  try {
    if (kind === 'image' || file.type.startsWith('image/')) {
      return await new Promise<ExtractedMetadata>((resolve) => {
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement('canvas');
          const maxSide = 240;
          const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
          canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
          canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
          const ctx = canvas.getContext('2d');
          ctx?.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve({
            duration_ms: null,
            width: img.naturalWidth,
            height: img.naturalHeight,
            thumbnail_data_url: canvas.toDataURL('image/jpeg', 0.72),
          });
        };
        img.onerror = () =>
          resolve({ duration_ms: null, width: null, height: null, thumbnail_data_url: null });
        img.src = objectUrl;
      });
    }

    if (kind === 'background' || file.type.startsWith('video/')) {
      return await new Promise<ExtractedMetadata>((resolve) => {
        const video = document.createElement('video');
        video.muted = true;
        video.playsInline = true;
        video.preload = 'metadata';

        const timeout = window.setTimeout(() => {
          resolve({ duration_ms: null, width: null, height: null, thumbnail_data_url: null });
        }, 5000);

        video.onloadedmetadata = () => {
          video.currentTime = Math.min(0.2, Math.max(0, (video.duration || 0) * 0.1));
        };

        video.onseeked = () => {
          window.clearTimeout(timeout);
          const canvas = document.createElement('canvas');
          const maxSide = 240;
          const vw = video.videoWidth || 1080;
          const vh = video.videoHeight || 1920;
          const scale = Math.min(1, maxSide / Math.max(vw, vh));
          canvas.width = Math.max(1, Math.round(vw * scale));
          canvas.height = Math.max(1, Math.round(vh * scale));
          const ctx = canvas.getContext('2d');
          ctx?.drawImage(video, 0, 0, canvas.width, canvas.height);
          resolve({
            duration_ms: Number.isFinite(video.duration) ? Math.round(video.duration * 1000) : null,
            width: video.videoWidth || null,
            height: video.videoHeight || null,
            thumbnail_data_url: canvas.toDataURL('image/jpeg', 0.7),
          });
        };

        video.onerror = () => {
          window.clearTimeout(timeout);
          resolve({ duration_ms: null, width: null, height: null, thumbnail_data_url: null });
        };

        video.src = objectUrl;
      });
    }

    // Audio
    return await new Promise<ExtractedMetadata>((resolve) => {
      const audio = document.createElement('audio');
      audio.preload = 'metadata';
      const timeout = window.setTimeout(() => {
        resolve({ duration_ms: null, width: null, height: null, thumbnail_data_url: null });
      }, 4000);
      audio.onloadedmetadata = () => {
        window.clearTimeout(timeout);
        resolve({
          duration_ms: Number.isFinite(audio.duration) ? Math.round(audio.duration * 1000) : null,
          width: null,
          height: null,
          thumbnail_data_url: null,
        });
      };
      audio.onerror = () => {
        window.clearTimeout(timeout);
        resolve({ duration_ms: null, width: null, height: null, thumbnail_data_url: null });
      };
      audio.src = objectUrl;
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function validateMediaFile(file: File, kind: MediaKind): string | null {
  const maxBytes = MEDIA_MAX_FILE_BYTES[kind];
  if (file.size > maxBytes) {
    return `File exceeds the ${formatBytes(maxBytes)} limit.`;
  }
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const type = file.type.toLowerCase();
  if (kind === 'background' && !type.startsWith('video/') && !['mp4', 'webm', 'mov', 'm4v'].includes(ext)) {
    return 'Unsupported video format.';
  }
  if (kind === 'image' && !type.startsWith('image/') && !['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) {
    return 'Unsupported image format.';
  }
  if (
    (kind === 'music' || kind === 'sfx' || kind === 'voice') &&
    !type.startsWith('audio/') &&
    !['mp3', 'wav', 'm4a', 'ogg', 'aac', 'flac', 'webm', 'opus'].includes(ext)
  ) {
    return 'Unsupported audio format.';
  }
  return null;
}

function getUploadMimeType(file: File, kind: MediaKind): string {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const mimeByExtension: Partial<Record<string, string>> =
    kind === 'background'
      ? {
          mp4: 'video/mp4',
          webm: 'video/webm',
          mov: 'video/quicktime',
          m4v: 'video/x-m4v',
        }
      : kind === 'image'
      ? {
          png: 'image/png',
          jpg: 'image/jpeg',
          jpeg: 'image/jpeg',
          webp: 'image/webp',
          gif: 'image/gif',
        }
      : {
          mp3: 'audio/mpeg',
          wav: 'audio/wav',
          m4a: 'audio/mp4',
          ogg: 'audio/ogg',
          aac: 'audio/aac',
          flac: 'audio/flac',
          webm: 'audio/webm',
          opus: 'audio/opus',
        };
  return file.type && file.type !== 'application/octet-stream'
    ? file.type
    : mimeByExtension[ext] ?? file.type ?? 'application/octet-stream';
}

interface CachedPlaybackUrl {
  url: string;
  expiresAt: number | null;
}

const SIGNED_URL_TTL_SECONDS = 3600;
const SIGNED_URL_REFRESH_MARGIN_MS = 60_000;
const urlCache = new Map<string, CachedPlaybackUrl>();

export const mediaRepository = {
  async clearLocalForUser(userId: string): Promise<void> {
    const db = await openLocalDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction([STORE_META, STORE_BLOBS], 'readwrite');
        const metaStore = tx.objectStore(STORE_META);
        const cursorRequest = metaStore.index('user_id').openCursor(IDBKeyRange.only(userId));
        cursorRequest.onsuccess = () => {
          const cursor = cursorRequest.result;
          if (!cursor) return;
          const item = cursor.value as MediaItem;
          const cachedUrl = urlCache.get(item.id)?.url;
          if (cachedUrl?.startsWith('blob:')) URL.revokeObjectURL(cachedUrl);
          urlCache.delete(item.id);
          tx.objectStore(STORE_BLOBS).delete(item.id);
          cursor.delete();
          cursor.continue();
        };
        cursorRequest.onerror = () =>
          reject(cursorRequest.error ?? new Error('Could not clear local media records.'));
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Could not clear local media records.'));
        tx.onabort = () => reject(tx.error ?? new Error('Could not clear local media records.'));
      });
    } finally {
      db.close();
    }
  },

  async list(
    mode: 'supabase' | 'local',
    userId: string,
    onRemoteError?: (error: Error) => void
  ): Promise<MediaItem[]> {
    const db = await openLocalDb();
    const localItems = await new Promise<MediaItem[]>((resolve, reject) => {
      const tx = db.transaction(STORE_META, 'readonly');
      const store = tx.objectStore(STORE_META);
      const index = store.index('user_id');
      const req = index.getAll(userId);
      req.onsuccess = () => {
        const rows = (req.result as MediaItem[]).sort(
          (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)
        );
        resolve(rows.map((item) => ({ ...item, storageMode: 'local' })));
      };
      req.onerror = () => reject(req.error ?? new Error('Failed to load media library.'));
    });

    if (mode !== 'supabase' || !supabase) return localItems;

    try {
      const { data, error } = await supabase
        .from('media')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false });
      if (error) throw new Error(error.message);
      const remoteItems = (data ?? []).map((row) => ({
        ...(row as Omit<MediaItem, 'thumbnail_data_url'>),
        thumbnail_data_url: null,
        storageMode: 'supabase' as const,
      }));
      return [...localItems, ...remoteItems].sort(
        (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)
      );
    } catch (err) {
      const remoteError = err instanceof Error ? err : new Error('Unable to load remote media.');
      if (!onRemoteError) throw remoteError;
      onRemoteError(remoteError);
      return localItems;
    }
  },

  async upload(
    userId: string,
    kind: MediaKind,
    file: File,
    onProgress?: (percent: number) => void
  ): Promise<MediaItem> {
    const validationErr = validateMediaFile(file, kind);
    if (validationErr) throw new Error(validationErr);

    onProgress?.(10);
    const metaPromise = extractMediaMetadata(file, kind);

    const id = makeUuid();
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storagePath = `${userId}/${kind}/${id}-${safeName}`;
    const baseName = file.name.replace(/\.[^.]+$/, '') || file.name;
    const mime = getUploadMimeType(file, kind);

    const meta = await metaPromise;
    onProgress?.(35);

    const item: MediaItem = {
      id,
      user_id: userId,
      storageMode: 'local',
      kind,
      name: baseName,
      storage_path: storagePath,
      mime,
      size_bytes: file.size,
      duration_ms: meta.duration_ms,
      width: meta.width,
      height: meta.height,
      thumbnail_data_url: meta.thumbnail_data_url,
      created_at: new Date().toISOString(),
    };

    const db = await openLocalDb();
    onProgress?.(85);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_META, STORE_BLOBS], 'readwrite');
      tx.objectStore(STORE_META).put(item);
      tx.objectStore(STORE_BLOBS).put(file, id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to store uploaded file.'));
    });

    onProgress?.(100);
    return item;
  },

  async rename(
    mode: 'supabase' | 'local',
    userId: string,
    id: string,
    name: string,
    storageMode?: 'local' | 'supabase'
  ): Promise<MediaItem> {
    const clean = name.trim() || 'Untitled media';
    if ((storageMode ?? mode) === 'supabase' && supabase) {
      const { data, error } = await supabase
        .from('media')
        .update({ name: clean })
        .eq('id', id)
        .eq('user_id', userId)
        .select('*')
        .single();
      if (error) throw new Error(error.message);
      return {
        ...(data as Omit<MediaItem, 'thumbnail_data_url'>),
        thumbnail_data_url: null,
        storageMode: 'supabase',
      };
    }

    const db = await openLocalDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_META, 'readwrite');
      const store = tx.objectStore(STORE_META);
      const getReq = store.get(id);
      getReq.onsuccess = () => {
        const existing = getReq.result as MediaItem | undefined;
        if (!existing || existing.user_id !== userId) {
          reject(new Error('Media item not found.'));
          return;
        }
        const updated: MediaItem = { ...existing, name: clean };
        store.put(updated);
        resolve(updated);
      };
      getReq.onerror = () => reject(getReq.error ?? new Error('Failed to rename media item.'));
    });
  },

  async remove(mode: 'supabase' | 'local', userId: string, item: MediaItem): Promise<void> {
    const cachedUrl = urlCache.get(item.id)?.url;
    if (cachedUrl?.startsWith('blob:')) {
      URL.revokeObjectURL(cachedUrl);
    }
    urlCache.delete(item.id);

    if ((item.storageMode ?? mode) === 'supabase' && supabase) {
      await supabase.storage.from('media').remove([item.storage_path]);
      const { error } = await supabase
        .from('media')
        .delete()
        .eq('id', item.id)
        .eq('user_id', userId);
      if (error) throw new Error(error.message);
      return;
    }

    const db = await openLocalDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_META, STORE_BLOBS], 'readwrite');
      tx.objectStore(STORE_META).delete(item.id);
      tx.objectStore(STORE_BLOBS).delete(item.id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to delete media item.'));
    });
  },

  async resolvePlaybackUrl(
    mode: 'supabase' | 'local',
    item: MediaItem,
    options: { forceRefresh?: boolean } = {}
  ): Promise<string | null> {
    const cached = urlCache.get(item.id);
    if (
      cached &&
      !options.forceRefresh &&
      (cached.expiresAt === null || cached.expiresAt > Date.now())
    ) {
      return cached.url;
    }

    if ((item.storageMode ?? mode) === 'supabase' && supabase) {
      const { data, error } = await supabase.storage
        .from('media')
        .createSignedUrl(item.storage_path, SIGNED_URL_TTL_SECONDS);
      if (error || !data?.signedUrl) return null;
      urlCache.set(item.id, {
        url: data.signedUrl,
        expiresAt:
          Date.now() +
          (SIGNED_URL_TTL_SECONDS * 1000 - SIGNED_URL_REFRESH_MARGIN_MS),
      });
      return data.signedUrl;
    }

    if (cached?.url.startsWith('blob:')) return cached.url;

    const db = await openLocalDb();
    const blob = await new Promise<Blob | null>((resolve, reject) => {
      const tx = db.transaction(STORE_BLOBS, 'readonly');
      const req = tx.objectStore(STORE_BLOBS).get(item.id);
      req.onsuccess = () => resolve((req.result as Blob | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error('Failed to read local media file.'));
    });
    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    urlCache.set(item.id, { url, expiresAt: null });
    return url;
  },
};
