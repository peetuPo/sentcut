export type MediaKind = 'background' | 'music' | 'sfx' | 'image' | 'voice';

export interface MediaItem {
  id: string;
  user_id: string;
  storageMode?: 'local' | 'supabase';
  kind: MediaKind;
  name: string;
  storage_path: string;
  mime: string;
  size_bytes: number;
  duration_ms: number | null;
  width: number | null;
  height: number | null;
  thumbnail_data_url: string | null;
  created_at: string;
}

export interface MediaUploadProgress {
  fileName: string;
  loaded: number;
  total: number;
  percent: number;
}
