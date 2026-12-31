/**
 * Single source of truth for product name and editor layout constants.
 */
export const APP_NAME = 'Sentcut';

export const SCHEMA_VERSION = 1;

export const LAYOUT_LIMITS = {
  leftPanel: { default: 320, min: 220, max: 480 },
  rightPanel: { default: 280, min: 220, max: 420 },
  timeline: { default: 260, min: 240, max: 420 },
} as const;

export const CANVAS_DIMENSIONS = {
  width: 1080,
  height: 1920,
} as const;

export const MAX_UNDO_HISTORY = 100;

export const AUTOSAVE_DEBOUNCE_MS = 700;

export const UI_EASE = [0.2, 0.8, 0.2, 1] as const;

export const MEDIA_MAX_FILE_BYTES = {
  background: 500 * 1024 * 1024, // 500 MB
  music: 50 * 1024 * 1024,       // 50 MB
  sfx: 20 * 1024 * 1024,         // 20 MB
  image: 15 * 1024 * 1024,       // 15 MB
  voice: 25 * 1024 * 1024,       // 25 MB
} as const;
