import { create } from 'zustand';
import { mediaRepository } from '../lib/mediaStore.ts';
import type { MediaItem, MediaKind, MediaUploadProgress } from '../types/media.ts';
import type { AuthMode } from './authStore.ts';

interface MediaState {
  items: MediaItem[];
  loading: boolean;
  error: string | null;
  uploadProgress: MediaUploadProgress | null;
  loadedForUser: string | null;

  load: (mode: AuthMode, userId: string) => Promise<void>;
  uploadFiles: (userId: string, kind: MediaKind, files: FileList | File[]) => Promise<MediaItem[]>;
  renameItem: (mode: AuthMode, userId: string, id: string, name: string) => Promise<void>;
  deleteItem: (mode: AuthMode, userId: string, item: MediaItem) => Promise<void>;
  getTotalBytes: () => number;
  clear: () => void;
}

export const useMediaStore = create<MediaState>((set, get) => ({
  items: [],
  loading: false,
  error: null,
  uploadProgress: null,
  loadedForUser: null,

  load: async (mode, userId) => {
    const itemIdsAtStart = new Set(
      get()
        .items.filter((item) => item.user_id === userId)
        .map((item) => item.id)
    );
    set({ loading: true, error: null });
    try {
      const items = await mediaRepository.list(mode, userId, (remoteError) => {
        set({ error: `Showing local media only. Could not load remote media: ${remoteError.message}` });
      });
      const listedIds = new Set(items.map((item) => item.id));
      set((state) => ({
        items: [
          ...state.items.filter(
            (item) =>
              item.user_id === userId &&
              !itemIdsAtStart.has(item.id) &&
              !listedIds.has(item.id)
          ),
          ...items,
        ],
        loading: false,
        loadedForUser: userId,
      }));
    } catch (err) {
      set({
        loading: false,
        error: err instanceof Error ? err.message : 'Unable to load media library.',
      });
    }
  },

  uploadFiles: async (userId, kind, fileList) => {
    const files = Array.from(fileList);
    if (files.length === 0) return [];
    const created: MediaItem[] = [];
    set({ error: null });

    for (const file of files) {
      set({
        uploadProgress: {
          fileName: file.name,
          loaded: 0,
          total: file.size,
          percent: 5,
        },
      });
      try {
        const item = await mediaRepository.upload(userId, kind, file, (percent) => {
          set({
            uploadProgress: {
              fileName: file.name,
              loaded: Math.round((percent / 100) * file.size),
              total: file.size,
              percent,
            },
          });
        });
        created.push(item);
        set((state) => ({ items: [item, ...state.items] }));
      } catch (err) {
        set({
          error: err instanceof Error ? err.message : `Failed to upload ${file.name}.`,
        });
      }
    }

    set({ uploadProgress: null });
    return created;
  },

  renameItem: async (mode, userId, id, name) => {
    const storageMode = get().items.find((item) => item.id === id)?.storageMode;
    const updated = await mediaRepository.rename(mode, userId, id, name, storageMode);
    set((state) => ({
      items: state.items.map((item) =>
        item.id === id ? { ...item, name: updated.name } : item
      ),
    }));
  },

  deleteItem: async (mode, userId, item) => {
    await mediaRepository.remove(mode, userId, item);
    set((state) => ({
      items: state.items.filter((i) => i.id !== item.id),
    }));
  },

  getTotalBytes: () => get().items.reduce((sum, item) => sum + item.size_bytes, 0),

  clear: () => set({ items: [], loading: false, error: null, uploadProgress: null, loadedForUser: null }),
}));
