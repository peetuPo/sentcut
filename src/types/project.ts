export type PlanTier = 'free' | 'pro' | 'studio';

export interface Profile {
  id: string;
  display_name: string;
  plan: PlanTier;
  created_at: string;
  updated_at: string;
}

export type ChatType = 'direct' | 'group';

export interface ScriptPerson {
  id: string;
  name: string;
  isMe?: boolean;
  avatar?: string | null;
  voice?: string;
  voiceStyle?: string;
  voiceSpeed?: number;
}

export type ReactionType =
  | 'love'
  | 'like'
  | 'dislike'
  | 'laugh'
  | 'emphasize'
  | 'question';

export interface ScriptItemBase {
  id: string;
  delay?: number;
  hold?: number;
  voiceOverride?: string;
  voiceTone?: string;
  skipVoice?: boolean;
}

export interface TextScriptItem extends ScriptItemBase {
  kind: 'text';
  from: string;
  text: string;
  typing?: number;
  sfx?: boolean;
}

export interface ImageScriptItem extends ScriptItemBase {
  kind: 'image';
  from: string;
  image: string;
  typing?: number;
  sfx?: boolean;
}

export interface WaitScriptItem extends ScriptItemBase {
  kind: 'wait';
  wait: number;
}

export interface ReactionScriptItem extends ScriptItemBase {
  kind: 'react';
  react: ReactionType;
  by: string;
  to: 'previous' | string;
}

export interface SystemScriptItem extends ScriptItemBase {
  kind: 'system';
  system: string;
}

export interface ReadReceiptScriptItem extends ScriptItemBase {
  kind: 'read';
  read: boolean;
  by?: string;
  label?: string;
}

export type ScriptItem =
  | TextScriptItem
  | ImageScriptItem
  | WaitScriptItem
  | ReactionScriptItem
  | SystemScriptItem
  | ReadReceiptScriptItem;

export interface ChatScript {
  chat: {
    title: string;
    type: ChatType;
  };
  people: ScriptPerson[];
  timeline: ScriptItem[];
}

export type ChatThemeMode = 'light' | 'dark';
export type DisplayMode = 'card' | 'full';
export type SafeAreaGuideMode = 'none' | 'tiktok' | 'reels' | 'shorts';

export interface ProjectSettings {
  fps: 30 | 60;
  chatTheme: ChatThemeMode;
  displayMode: DisplayMode;
  smsMode: boolean;
  cardScale: number;
  cardOffsetY: number;
  cardRadius: number;
  cardShadow: number;
  backgroundColor: string;
  backgroundDim: number;
  statusBarTime: string;
  statusBarBattery: number;
  unreadCount: number;
  safeAreaGuide: SafeAreaGuideMode;
  showKeyboard: boolean;
  previewHalfRes: boolean;
  sendSfxVolume: number;
  receiveSfxVolume: number;
  musicDuckingEnabled: boolean;
  musicDuckingLevel: number;
  skipEmojiInVoice: boolean;
  voiceGapSec: number;
  videoEndSeconds: number | null;
  backgroundMediaId: string | null;
  backgroundLoop: boolean;
  backgroundMuted: boolean;
  backgroundSpeed: number;
  backgroundStartOffset: number;
  backgroundCropX: number;
  backgroundCropY: number;
  backgroundZoom: number;
}

export type TrackId =
  | 'background'
  | 'messages'
  | 'voice'
  | 'music'
  | 'sfx';

export interface TrackState {
  id: TrackId;
  label: string;
  muted: boolean;
  solo: boolean;
  locked: boolean;
  hidden: boolean;
}

export type ClipTrackId = 'background' | 'music' | 'sfx' | 'voice';

export interface TimelineClip {
  id: string;
  trackId: ClipTrackId;
  mediaId: string | null;
  name: string;
  startTime: number;
  duration: number;
  sourceOffset: number;
  sourceDuration: number;
  volume: number;
  fadeIn: number;
  fadeOut: number;
  loop: boolean;
  muted: boolean;
  linkedItemId?: string;
}

export interface VoiceClipMeta {
  itemId: string;
  mediaId: string;
  hash: string;
  voice: string;
  style: string;
  speed: number;
  durationSec: number;
  source: 'tts' | 'upload';
  updatedAt: string;
}

export interface TimelineData {
  tracks: Record<TrackId, TrackState>;
  clips: TimelineClip[];
  voiceClips: Record<string, VoiceClipMeta>;
  zoomPxPerSec: number;
  rippleMode: boolean;
  snapEnabled: boolean;
  playheadSeconds: number;
}

export interface ProjectRecord {
  id: string;
  user_id: string;
  title: string;
  script: ChatScript;
  settings: ProjectSettings;
  timeline: TimelineData;
  thumbnail_path: string | null;
  schema_version: number;
  created_at: string;
  updated_at: string;
}

export interface PanelSizes {
  leftPanelWidth: number;
  rightPanelWidth: number;
  timelineHeight: number;
}

export type SaveStatus =
  | 'saved'
  | 'saving'
  | 'unsaved'
  | 'offline'
  | 'conflict'
  | 'error';

export type LeftRailTab =
  | 'script'
  | 'chat-style'
  | 'media'
  | 'voices'
  | 'audio'
  | 'project'
  | 'history';
