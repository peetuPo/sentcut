import { z } from 'zod';
import { SCHEMA_VERSION } from '../config/app.ts';
import type {
  ChatScript,
  ProjectRecord,
  ProjectSettings,
  TimelineData,
  TrackId,
  TrackState,
} from '../types/project.ts';

export const reactionTypeSchema = z.enum([
  'love',
  'like',
  'dislike',
  'laugh',
  'emphasize',
  'question',
]);

export const scriptPersonSchema = z.object({
  id: z.string().min(1, 'Person id cannot be empty'),
  name: z.string().min(1, 'Person name cannot be empty'),
  isMe: z.boolean().optional(),
  avatar: z.string().nullable().optional(),
  voice: z.string().optional(),
  voiceStyle: z.string().optional(),
  voiceSpeed: z.number().min(0.5).max(2.0).optional(),
});

const itemBaseSchema = {
  id: z.string().min(1),
  delay: z.number().min(0).max(60).optional(),
  hold: z.number().min(0.1).max(60).optional(),
  voiceOverride: z.string().optional(),
  voiceTone: z.string().max(240).optional(),
  skipVoice: z.boolean().optional(),
};

export const scriptItemSchema = z.discriminatedUnion('kind', [
  z.object({
    ...itemBaseSchema,
    kind: z.literal('text'),
    from: z.string().min(1),
    text: z.string(),
    typing: z.number().min(0).max(30).optional(),
    sfx: z.boolean().optional(),
  }),
  z.object({
    ...itemBaseSchema,
    kind: z.literal('image'),
    from: z.string().min(1),
    image: z.string().min(1),
    typing: z.number().min(0).max(30).optional(),
    sfx: z.boolean().optional(),
  }),
  z.object({
    ...itemBaseSchema,
    kind: z.literal('wait'),
    wait: z.number().min(0).max(60),
  }),
  z.object({
    ...itemBaseSchema,
    kind: z.literal('react'),
    react: reactionTypeSchema,
    by: z.string().min(1),
    to: z.string().min(1),
  }),
  z.object({
    ...itemBaseSchema,
    kind: z.literal('system'),
    system: z.string().min(1),
  }),
  z.object({
    ...itemBaseSchema,
    kind: z.literal('read'),
    read: z.boolean(),
    by: z.string().optional(),
    label: z.string().optional(),
  }),
]);

export const chatScriptSchema = z
  .object({
    chat: z.object({
      title: z.string(),
      type: z.enum(['direct', 'group']),
    }),
    people: z.array(scriptPersonSchema).min(1, 'At least one person is required'),
    timeline: z.array(scriptItemSchema),
  })
  .superRefine((data, ctx) => {
    const meCount = data.people.filter((p) => p.isMe === true).length;
    if (meCount !== 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['people'],
        message: 'Exactly one person must have "isMe": true',
      });
    }
    const personIds = new Set(data.people.map((p) => p.id));
    data.timeline.forEach((item, index) => {
      if ((item.kind === 'text' || item.kind === 'image') && !personIds.has(item.from)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['timeline', index, 'from'],
          message: `Unknown sender "${item.from}"`,
        });
      }
      if (item.kind === 'react' && !personIds.has(item.by)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['timeline', index, 'by'],
          message: `Unknown reactor "${item.by}"`,
        });
      }
    });
  });

export const projectSettingsSchema = z.object({
  fps: z.union([z.literal(30), z.literal(60)]),
  chatTheme: z.enum(['light', 'dark']),
  displayMode: z.enum(['card', 'full']),
  smsMode: z.boolean(),
  cardScale: z.number().min(0.5).max(1.2),
  cardOffsetY: z.number().min(-400).max(400),
  cardRadius: z.number().min(0).max(48),
  cardShadow: z.number().min(0).max(1),
  backgroundColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  backgroundDim: z.number().min(0).max(0.9),
  statusBarTime: z.string().max(10),
  statusBarBattery: z.number().int().min(1).max(100),
  unreadCount: z.number().int().min(0).max(999),
  safeAreaGuide: z.enum(['none', 'tiktok', 'reels', 'shorts']),
  showKeyboard: z.boolean(),
  previewHalfRes: z.boolean(),
  sendSfxVolume: z.number().min(0).max(1).default(0.7),
  receiveSfxVolume: z.number().min(0).max(1).default(0.7),
  musicDuckingEnabled: z.boolean().default(true),
  musicDuckingLevel: z.number().min(0).max(1).default(0.25),
  skipEmojiInVoice: z.boolean().default(true),
  voiceGapSec: z.number().min(0).max(5).default(0.25),
  videoEndSeconds: z.number().min(0.5).max(3600).nullable().default(null),
  backgroundMediaId: z.string().nullable().default(null),
  backgroundLoop: z.boolean().default(true),
  backgroundMuted: z.boolean().default(true),
  backgroundSpeed: z.number().min(0.25).max(2.0).default(1),
  backgroundStartOffset: z.number().min(0).max(3600).default(0),
  backgroundCropX: z.number().min(-1).max(1).default(0),
  backgroundCropY: z.number().min(-1).max(1).default(0),
  backgroundZoom: z.number().min(1).max(2.5).default(1),
});

export const trackIdSchema = z.enum([
  'background',
  'messages',
  'voice',
  'music',
  'sfx',
]);

export const trackStateSchema = z.object({
  id: trackIdSchema,
  label: z.string(),
  muted: z.boolean(),
  solo: z.boolean(),
  locked: z.boolean(),
  hidden: z.boolean(),
});

export const timelineClipSchema = z.object({
  id: z.string().min(1),
  trackId: z.enum(['background', 'music', 'sfx', 'voice']),
  mediaId: z.string().nullable(),
  name: z.string(),
  startTime: z.number().min(0),
  duration: z.number().min(0.05),
  sourceOffset: z.number().min(0).default(0),
  sourceDuration: z.number().min(0.05).default(10),
  volume: z.number().min(0).max(1).default(1),
  fadeIn: z.number().min(0).max(30).default(0),
  fadeOut: z.number().min(0).max(30).default(0),
  loop: z.boolean().default(false),
  muted: z.boolean().default(false),
  linkedItemId: z.string().optional(),
});

export const voiceClipMetaSchema = z.object({
  itemId: z.string().min(1),
  mediaId: z.string().min(1),
  hash: z.string().min(1),
  voice: z.string().min(1),
  style: z.string().default(''),
  speed: z.number().min(0.5).max(2.0).default(1),
  durationSec: z.number().min(0.05),
  source: z.enum(['tts', 'upload']).default('tts'),
  updatedAt: z.string(),
});

export const timelineDataSchema = z.object({
  tracks: z.record(trackIdSchema, trackStateSchema),
  clips: z.array(timelineClipSchema).default([]),
  voiceClips: z.record(z.string(), voiceClipMetaSchema).default({}),
  zoomPxPerSec: z.number().min(10).max(400),
  rippleMode: z.boolean(),
  snapEnabled: z.boolean(),
  playheadSeconds: z.number().min(0),
});

export const TRACK_ORDER: readonly TrackId[] = [
  'background',
  'messages',
  'voice',
  'music',
  'sfx',
] as const;

export function createDefaultTracks(): Record<TrackId, TrackState> {
  return {
    background: { id: 'background', label: 'Background', muted: false, solo: false, locked: false, hidden: false },
    messages: { id: 'messages', label: 'Messages', muted: false, solo: false, locked: false, hidden: false },
    voice: { id: 'voice', label: 'Voice', muted: false, solo: false, locked: false, hidden: false },
    music: { id: 'music', label: 'Music', muted: false, solo: false, locked: false, hidden: false },
    sfx: { id: 'sfx', label: 'Sound effects', muted: false, solo: false, locked: false, hidden: false },
  };
}

export function createDefaultSettings(): ProjectSettings {
  return {
    fps: 30,
    chatTheme: 'light',
    displayMode: 'card',
    smsMode: false,
    cardScale: 0.9,
    cardOffsetY: 0,
    cardRadius: 24,
    cardShadow: 0.35,
    backgroundColor: '#161618',
    backgroundDim: 0,
    statusBarTime: '9:41',
    statusBarBattery: 88,
    unreadCount: 0,
    safeAreaGuide: 'none',
    showKeyboard: false,
    previewHalfRes: false,
    sendSfxVolume: 0.7,
    receiveSfxVolume: 0.7,
    musicDuckingEnabled: true,
    musicDuckingLevel: 0.25,
    skipEmojiInVoice: true,
    voiceGapSec: 0.25,
    videoEndSeconds: null,
    backgroundMediaId: null,
    backgroundLoop: true,
    backgroundMuted: true,
    backgroundSpeed: 1,
    backgroundStartOffset: 0,
    backgroundCropX: 0,
    backgroundCropY: 0,
    backgroundZoom: 1,
  };
}

export function createDefaultScript(): ChatScript {
  return {
    chat: { title: '', type: 'direct' },
    people: [{ id: 'me', name: 'Me', isMe: true, avatar: null }],
    timeline: [],
  };
}

export function createDefaultTimeline(): TimelineData {
  return {
    tracks: createDefaultTracks(),
    clips: [],
    voiceClips: {},
    zoomPxPerSec: 60,
    rippleMode: false,
    snapEnabled: true,
    playheadSeconds: 0,
  };
}

export function normalizeProjectRecord(raw: Partial<ProjectRecord> & { id: string; user_id: string }): ProjectRecord {
  const now = new Date().toISOString();
  const parsedSettings = projectSettingsSchema.safeParse({
    ...createDefaultSettings(),
    ...(raw.settings ?? {}),
  });
  const parsedScript = chatScriptSchema.safeParse(raw.script);
  const defaultTracks = createDefaultTracks();
  const rawTracks = raw.timeline?.tracks;
  const mergedTracks: Record<TrackId, TrackState> = { ...defaultTracks };
  if (rawTracks) {
    for (const id of TRACK_ORDER) {
      if (rawTracks[id]) {
        mergedTracks[id] = { ...defaultTracks[id], ...rawTracks[id], id };
      }
    }
  }
  const parsedTimeline = timelineDataSchema.safeParse({
    ...createDefaultTimeline(),
    ...(raw.timeline ?? {}),
    tracks: mergedTracks,
  });

  return {
    id: raw.id,
    user_id: raw.user_id,
    title: typeof raw.title === 'string' && raw.title.trim().length > 0 ? raw.title : 'Untitled project',
    script: parsedScript.success ? parsedScript.data : createDefaultScript(),
    settings: parsedSettings.success ? parsedSettings.data : createDefaultSettings(),
    timeline: parsedTimeline.success ? parsedTimeline.data : createDefaultTimeline(),
    thumbnail_path: raw.thumbnail_path ?? null,
    schema_version: typeof raw.schema_version === 'number' ? raw.schema_version : SCHEMA_VERSION,
    created_at: raw.created_at ?? now,
    updated_at: raw.updated_at ?? now,
  };
}
