import { z } from 'zod';
import { compileTimeline, type CompileOptions } from '../engine/compiler.ts';
import { supabase } from './supabase.ts';
import { apiUrl } from './paths.ts';
import type {
  ChatScript,
  ProjectRecord,
  ProjectSettings,
  TimelineClip,
  TimelineData,
  VoiceClipMeta,
} from '../types/project.ts';

export const VOICE_OPTIONS: ReadonlyArray<{ id: string; label: string; note: string }> = [
  { id: 'Ashley', label: 'Ashley', note: 'Inworld TTS-2' },
  { id: 'Dennis', label: 'Dennis', note: 'Inworld TTS-2' },
];

export interface TtsVoiceOption {
  id: string;
  label: string;
  note: string;
}

export interface TtsCharacterUsage {
  limit: number;
  used: number;
  remaining: number;
  resetsAt: string;
}

export class TtsRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly usage?: TtsCharacterUsage
  ) {
    super(message);
    this.name = 'TtsRequestError';
  }
}

const ttsCharacterUsageSchema = z.object({
  limit: z.number().int().positive(),
  used: z.number().int().nonnegative(),
  remaining: z.number().int().nonnegative(),
  resetsAt: z.string().min(1),
});
const ttsUsageResponseSchema = z.object({
  periodStart: z.string().min(1),
  usage: ttsCharacterUsageSchema,
});

const LEGACY_GOOGLE_VOICE_IDS = new Set([
  'Kore',
  'Puck',
  'Charon',
  'Fenrir',
  'Zephyr',
  'Aoede',
  'Leda',
  'Orus',
]);

export function stripEmojisForSpeech(text: string): string {
  return text
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/\uFE0F|\u200D/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function computeVoiceHash(
  text: string,
  voice: string,
  speed: number,
  skipEmoji: boolean,
  tone = ''
): string {
  const input = `inworld-tts-2|${text}|${voice}|${speed.toFixed(2)}|${tone.trim()}|${skipEmoji ? '1' : '0'}`;
  // Deterministic FNV-1a 32-bit hash encoded base36
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `vh_${(h >>> 0).toString(36)}`;
}

export function base64ToWavFile(base64: string, mimeType: string, fileName: string): File {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const safeMime = mimeType || 'audio/wav';
  const blob = new Blob([bytes], { type: safeMime });
  return new File([blob], fileName, { type: safeMime });
}

export function buildVoiceDurationMap(
  voiceClips: Record<string, VoiceClipMeta> | undefined
): Record<string, number> {
  const map: Record<string, number> = {};
  if (!voiceClips) return map;
  for (const [itemId, meta] of Object.entries(voiceClips)) {
    if (meta.durationSec > 0) {
      map[itemId] = meta.durationSec;
    }
  }
  return map;
}

export function getCompileOptionsForProject(
  settings: Pick<ProjectSettings, 'voiceGapSec' | 'sendSfxVolume' | 'receiveSfxVolume'>,
  timeline: Pick<TimelineData, 'voiceClips' | 'tracks'>
): CompileOptions {
  const anySolo = Object.values(timeline.tracks).some((t) => t.solo);
  const sfxMuted = timeline.tracks.sfx.muted || (anySolo && !timeline.tracks.sfx.solo);
  return {
    voiceDurationsSec: buildVoiceDurationMap(timeline.voiceClips),
    voiceGapSec: settings.voiceGapSec,
    sfxMuted,
    sendSfxVolume: settings.sendSfxVolume,
    receiveSfxVolume: settings.receiveSfxVolume,
  };
}

/**
 * Deterministically rearranges all linked voice clips so each one starts at its
 * message's `voiceStartTime` (right after the send/receive SFX chime completes)
 * and removes any orphaned voice clips whose script message no longer exists.
 */
export function realignVoiceClips(
  script: ChatScript,
  settings: ProjectRecord['settings'],
  timeline: TimelineData
): TimelineData {
  const textItemIds = new Set(
    script.timeline.filter((i) => i.kind === 'text').map((i) => i.id)
  );

  // Drop orphaned voice metadata entries whose text message was deleted
  const nextVoiceClips: Record<string, VoiceClipMeta> = {};
  for (const [itemId, meta] of Object.entries(timeline.voiceClips)) {
    if (textItemIds.has(itemId)) {
      nextVoiceClips[itemId] = meta;
    }
  }

  const compiled = compileTimeline(
    script,
    getCompileOptionsForProject(settings, { ...timeline, voiceClips: nextVoiceClips })
  );

  const labelByItemId = new Map<string, string>();
  for (const item of script.timeline) {
    if (item.kind === 'text') {
      labelByItemId.set(item.id, item.text.trim().slice(0, 28) || 'Voice line');
    }
  }

  const existingLinked = new Map<string, TimelineClip>();
  const nonLinkedClips: TimelineClip[] = [];
  for (const clip of timeline.clips) {
    if (clip.trackId === 'voice' && clip.linkedItemId) {
      if (nextVoiceClips[clip.linkedItemId]) {
        existingLinked.set(clip.linkedItemId, clip);
      }
    } else {
      nonLinkedClips.push(clip);
    }
  }

  const alignedVoiceClips: TimelineClip[] = [];
  for (const item of script.timeline) {
    if (item.kind !== 'text') continue;
    const meta = nextVoiceClips[item.id];
    const ev = compiled.byItemId[item.id];
    if (!meta || !ev) continue;

    const existing = existingLinked.get(item.id);
    const startTime = Math.max(0, Math.round(ev.voiceStartTime * 1000) / 1000);
    const dur = Math.max(0.1, Math.round(meta.durationSec * 1000) / 1000);

    alignedVoiceClips.push({
      id: existing?.id ?? `clip_v_${item.id}`,
      trackId: 'voice',
      mediaId: meta.mediaId,
      name: existing?.name ?? labelByItemId.get(item.id) ?? 'Voice line',
      startTime,
      duration: dur,
      sourceOffset: 0,
      sourceDuration: dur,
      volume: existing?.volume ?? 1,
      fadeIn: existing?.fadeIn ?? 0.02,
      fadeOut: existing?.fadeOut ?? 0.04,
      loop: false,
      muted: existing?.muted ?? false,
      linkedItemId: item.id,
    });
  }

  return {
    ...timeline,
    voiceClips: nextVoiceClips,
    clips: [...nonLinkedClips, ...alignedVoiceClips],
  };
}

export function getEffectiveVoiceConfig(
  script: ChatScript,
  itemId: string
): { voice: string; speed: number; text: string; tone: string; skip: boolean } | null {
  const item = script.timeline.find((i) => i.id === itemId);
  if (!item || item.kind !== 'text') return null;
  const person = script.people.find((p) => p.id === item.from);
  const defaultVoice = person?.isMe ? 'Ashley' : 'Dennis';
  const selectedVoice = item.voiceOverride || person?.voice || defaultVoice;
  return {
    voice: LEGACY_GOOGLE_VOICE_IDS.has(selectedVoice) ? defaultVoice : selectedVoice,
    speed: person?.voiceSpeed ?? 1,
    text: item.text,
    tone: item.voiceTone?.trim() || person?.voiceStyle?.trim() || '',
    skip: Boolean(item.skipVoice),
  };
}

async function getTtsHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (supabase) {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export async function requestTtsVoices(signal?: AbortSignal): Promise<TtsVoiceOption[]> {
  const res = await fetch(apiUrl('/api/tts/voices'), {
    headers: await getTtsHeaders(),
    signal,
  });
  const payload = (await res.json().catch(() => ({}))) as {
    voices?: Array<{ voiceId?: string; displayName?: string; description?: string }>;
    error?: string;
  };
  if (!res.ok || !Array.isArray(payload.voices)) {
    throw new Error(payload.error || `Could not load Inworld voices (${res.status}).`);
  }
  return payload.voices
    .filter((voice) => typeof voice.voiceId === 'string' && voice.voiceId.length > 0)
    .map((voice) => ({
      id: voice.voiceId!,
      label: voice.displayName || voice.voiceId!,
      note: voice.description || 'Inworld TTS-2',
    }));
}

export async function requestTtsAudio(params: {
  text: string;
  voice: string;
  speed?: number;
  tone?: string;
  signal?: AbortSignal;
}): Promise<{
  audioBase64: string;
  mimeType: string;
  model: string;
  usage?: TtsCharacterUsage;
}> {
  const res = await fetch(apiUrl('/api/tts'), {
    method: 'POST',
    headers: await getTtsHeaders(),
    signal: params.signal,
    body: JSON.stringify({
      text: params.text,
      voice: params.voice,
      speed: params.speed,
      tone: params.tone,
    }),
  });

  const payload = (await res.json().catch(() => ({}))) as {
    audioBase64?: string;
    mimeType?: string;
    model?: string;
    error?: string;
    usage?: unknown;
  };
  const usageResult = ttsCharacterUsageSchema.safeParse(payload.usage);
  const usage = usageResult.success ? usageResult.data : undefined;

  if (!res.ok || !payload.audioBase64) {
    throw new TtsRequestError(
      payload.error || `Voice generation failed (${res.status}).`,
      res.status,
      usage
    );
  }

  return {
    audioBase64: payload.audioBase64,
    mimeType: payload.mimeType || 'audio/wav',
    model: payload.model || 'inworld-tts-2',
    usage,
  };
}

export async function requestTtsCharacterUsage(
  signal?: AbortSignal
): Promise<TtsCharacterUsage> {
  const res = await fetch(apiUrl('/api/tts/usage'), {
    headers: await getTtsHeaders(),
    signal,
  });
  const payload: unknown = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errorPayload = z.object({ error: z.string().optional() }).safeParse(payload);
    if (res.status === 404 && errorPayload.success && errorPayload.data.error === 'API route not found.') {
      throw new Error(
        import.meta.env.DEV
          ? 'AI voice usage route not found. Restart the local dev server to load the latest API endpoint.'
          : 'AI voice usage route is missing from this deployment. Redeploy the server to enable usage tracking.'
      );
    }
    throw new Error(
      (errorPayload.success && errorPayload.data.error) ||
        `Could not load AI voice usage (${res.status}).`
    );
  }
  const result = ttsUsageResponseSchema.safeParse(payload);
  if (!result.success) {
    throw new Error('The AI voice usage response was invalid.');
  }
  return result.data.usage;
}
