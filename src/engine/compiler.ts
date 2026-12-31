import { clamp } from '../lib/format.ts';
import type { ChatScript, ReactionType, ScriptItem } from '../types/project.ts';

export type CompiledEventKind = 'message' | 'system' | 'react' | 'read' | 'wait';

/**
 * Measured body duration of the bundled iPhone send/receive MP3s (silencedetect at -35dB).
 * Voices start right after the audible chime finishes so speech never clashes with the SFX.
 */
export const SEND_VOICE_LEAD_SEC = 0.36;
export const RECEIVE_VOICE_LEAD_SEC = 0.43;
export const MESSAGE_START_DELAY_SEC = 0.15;

export interface CompiledEvent {
  id: string;
  itemId: string;
  kind: CompiledEventKind;
  /** Time when typing indicator / input typing / delay begins. */
  startTime: number;
  /** Time when typing begins (startTime + explicit delay + a short start pause). */
  actionStartTime: number;
  /** Time when the message bubble lands, reaction pops, or receipt flips. */
  appearTime: number;
  /** Time when the voice clip starts speaking (appearTime + SFX lead-in when SFX plays). */
  voiceStartTime: number;
  /** Seconds between appearTime and voiceStartTime. */
  voiceLeadSec: number;
  /** Time when reading pause finishes and the next event starts. */
  endTime: number;
  typingDuration: number;
  holdDuration: number;
  fromId?: string;
  isMe: boolean;
  text?: string;
  image?: string;
  reaction?: ReactionType;
  targetItemId?: string;
  systemText?: string;
  receiptLabel?: string;
  isRead?: boolean;
  sfxEnabled: boolean;
  voiceDurationSec?: number;
}

export interface CompiledTimeline {
  events: CompiledEvent[];
  durationSeconds: number;
  /** Total time per message item ID for fast lookups. */
  byItemId: Record<string, CompiledEvent>;
}

export interface CompileOptions {
  /** Measured voice clip durations keyed by script item id (in seconds). */
  voiceDurationsSec?: Record<string, number>;
  /** Extra pause after a voice finishes playing (seconds). */
  voiceGapSec?: number;
  /** Tail hold added after the final event (seconds). */
  outroHoldSec?: number;
  /** Whether the SFX track is effectively muted (muted or overridden by solo). */
  sfxMuted?: boolean;
  /** Outgoing send SFX volume (0..1). */
  sendSfxVolume?: number;
  /** Incoming receive SFX volume (0..1). */
  receiveSfxVolume?: number;
}

export function getVoiceLeadSec(
  isMe: boolean,
  sfxEnabled: boolean,
  options?: Pick<CompileOptions, 'sfxMuted' | 'sendSfxVolume' | 'receiveSfxVolume'>
): number {
  if (!sfxEnabled || options?.sfxMuted) return 0;
  const vol = isMe ? (options?.sendSfxVolume ?? 0.7) : (options?.receiveSfxVolume ?? 0.7);
  if (vol <= 0) return 0;
  return isMe ? SEND_VOICE_LEAD_SEC : RECEIVE_VOICE_LEAD_SEC;
}

export function estimateTypingDuration(item: Extract<ScriptItem, { kind: 'text' | 'image' }>): number {
  if (typeof item.typing === 'number') {
    return clamp(item.typing, 0, 30);
  }
  if (item.kind === 'image') {
    return 0.7;
  }
  const len = item.text.trim().length;
  return clamp(0.3 + len * 0.032, 0.5, 2.4);
}

export function getTypingCharacterCount(text: string, elapsedSec: number, durationSec: number): number {
  const chars = Array.from(text);
  if (chars.length === 0 || durationSec <= 0 || elapsedSec <= 0) return 0;

  const weights = new Array<number>(chars.length).fill(0);
  let cursor = 0;
  let previousToken = '';

  while (cursor < chars.length) {
    if (/\s/u.test(chars[cursor])) {
      weights[cursor] = chars[cursor] === '\n' ? 0.12 : 0.04;
      cursor++;
      continue;
    }

    const start = cursor;
    while (cursor < chars.length && !/\s/u.test(chars[cursor])) cursor++;
    const token = chars.slice(start, cursor);
    const letterIndexes = token
      .map((char, index) => (/\p{L}|\p{N}/u.test(char) ? index : -1))
      .filter((index) => index >= 0);
    const letterIndexSet = new Set(letterIndexes);

    if (letterIndexes.length === 0) {
      for (let index = start; index < cursor; index++) weights[index] = 0.2;
      continue;
    }

    const tokenText = token.join('');
    const syllables = Math.max(
      1,
      (tokenText.toLowerCase().match(/[aeiouy]+/gu)?.length ?? 1) -
        (/[aeiouy]e$/iu.test(tokenText) ? 1 : 0)
    );
    const rawWeights = letterIndexes.map((tokenIndex, index) => {
      const char = token[tokenIndex];
      const previous = token[tokenIndex - 1];
      let weight = 1;
      if (previous && char.toLowerCase() === previous.toLowerCase()) weight *= 0.5;
      if (char !== char.toLowerCase()) weight += 0.15;
      if ('qazpm'.includes(char.toLowerCase())) weight *= 1.08;
      else if ('etaoinsrh'.includes(char.toLowerCase())) weight *= 0.94;
      if (index === 0 && start === 0) weight *= 0.45;
      return weight;
    });
    const rawTotal = rawWeights.reduce((sum, weight) => sum + weight, 0);
    const wordPause = start === 0 ? 0 : /[.!?,;:…]$/u.test(previousToken) ? 0.32 : 0.18;

    letterIndexes.forEach((tokenIndex, index) => {
      weights[start + tokenIndex] =
        (rawWeights[index] / rawTotal) * syllables + (index === 0 ? wordPause : 0);
    });
    for (let index = 0; index < token.length; index++) {
      if (letterIndexSet.has(index)) continue;
      const char = token[index];
      weights[start + index] = /[.!?,;:…]/u.test(char) ? 0.12 : 0.04;
      if (/[.!?,;:…]/u.test(char) && index + 1 < token.length) {
        weights[start + index + 1] += 0.28;
      }
    }
    previousToken = tokenText;
  }

  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const elapsedWeight = Math.min(1, elapsedSec / durationSec) * totalWeight;
  let cumulativeWeight = 0;

  for (let index = 0; index < weights.length; index++) {
    cumulativeWeight += weights[index];
    if (elapsedWeight < cumulativeWeight) return index;
  }

  return chars.length;
}

export function estimateHoldDuration(
  item: Extract<ScriptItem, { kind: 'text' | 'image' }>,
  voiceDurationSec?: number,
  voiceGapSec = 0.25,
  voiceLeadSec = 0
): number {
  if (typeof item.hold === 'number' && Number.isFinite(item.hold)) {
    return clamp(item.hold, 0.1, 60);
  }
  if (typeof voiceDurationSec === 'number' && voiceDurationSec > 0) {
    return voiceLeadSec + voiceDurationSec + voiceGapSec;
  }
  if (item.kind === 'image') {
    return 1.3;
  }
  const len = item.text.trim().length;
  return clamp(0.6 + len * 0.024, 0.75, 2.4);
}

/**
 * Pure deterministic compiler converting a ChatScript into a flat list of timed events.
 * Zero side effects, zero Date.now(), zero randomness.
 */
export function compileTimeline(
  script: ChatScript,
  options?: CompileOptions
): CompiledTimeline {
  const peopleById = new Map(script.people.map((p) => [p.id, p]));
  const voiceMap = options?.voiceDurationsSec ?? {};
  const voiceGapSec = options?.voiceGapSec ?? 0.25;
  const outroHoldSec = options?.outroHoldSec ?? 1.2;

  const events: CompiledEvent[] = [];
  const byItemId: Record<string, CompiledEvent> = {};

  let cursor = 0.25; // slight breathing room at frame 0
  let lastMessageItemId: string | undefined;
  let lastOutgoingItemId: string | undefined;

  for (const item of script.timeline) {
    if (item.kind === 'wait') {
      const dur = clamp(item.wait, 0, 60);
      const ev: CompiledEvent = {
        id: `ev_${item.id}`,
        itemId: item.id,
        kind: 'wait',
        startTime: cursor,
        actionStartTime: cursor,
        appearTime: cursor,
        voiceStartTime: cursor,
        voiceLeadSec: 0,
        endTime: cursor + dur,
        typingDuration: 0,
        holdDuration: dur,
        isMe: false,
        sfxEnabled: false,
      };
      events.push(ev);
      byItemId[item.id] = ev;
      cursor = ev.endTime;
      continue;
    }

    if (item.kind === 'system') {
      const delay = clamp(item.delay ?? 0, 0, 60);
      const appear = cursor + delay;
      const ev: CompiledEvent = {
        id: `ev_${item.id}`,
        itemId: item.id,
        kind: 'system',
        startTime: cursor,
        actionStartTime: appear,
        appearTime: appear,
        voiceStartTime: appear,
        voiceLeadSec: 0,
        endTime: appear + 0.35,
        typingDuration: 0,
        holdDuration: 0.35,
        isMe: false,
        systemText: item.system,
        sfxEnabled: false,
      };
      events.push(ev);
      byItemId[item.id] = ev;
      cursor = ev.endTime;
      continue;
    }

    if (item.kind === 'react') {
      const delay = clamp(item.delay ?? 0, 0, 60);
      const appear = cursor + delay + 0.25;
      const targetItemId = item.to === 'previous' ? lastMessageItemId : item.to;
      const byPerson = peopleById.get(item.by);
      const ev: CompiledEvent = {
        id: `ev_${item.id}`,
        itemId: item.id,
        kind: 'react',
        startTime: cursor,
        actionStartTime: cursor + delay,
        appearTime: appear,
        voiceStartTime: appear,
        voiceLeadSec: 0,
        endTime: appear + 0.65,
        typingDuration: 0,
        holdDuration: 0.65,
        fromId: item.by,
        isMe: Boolean(byPerson?.isMe),
        reaction: item.react,
        targetItemId,
        sfxEnabled: false,
      };
      events.push(ev);
      byItemId[item.id] = ev;
      cursor = ev.endTime;
      continue;
    }

    if (item.kind === 'read') {
      const delay = clamp(item.delay ?? 0, 0, 60);
      const appear = cursor + delay + 0.15;
      const ev: CompiledEvent = {
        id: `ev_${item.id}`,
        itemId: item.id,
        kind: 'read',
        startTime: cursor,
        actionStartTime: cursor + delay,
        appearTime: appear,
        voiceStartTime: appear,
        voiceLeadSec: 0,
        endTime: appear + 0.6,
        typingDuration: 0,
        holdDuration: 0.6,
        isMe: false,
        targetItemId: lastOutgoingItemId,
        isRead: item.read,
        receiptLabel: item.label ?? (item.read ? 'Read' : 'Delivered'),
        sfxEnabled: false,
      };
      events.push(ev);
      byItemId[item.id] = ev;
      cursor = ev.endTime;
      continue;
    }

    // Text or Image message
    const sender = peopleById.get(item.from);
    const isMe = Boolean(sender?.isMe);
    const delay = clamp(item.delay ?? 0, 0, 60);
    const sfxEnabled = item.sfx !== false;
    const voiceSec = voiceMap[item.id];
    const hasVoice = typeof voiceSec === 'number' && voiceSec > 0;

    // Outgoing ("my") voices play while I type the message so the other person
    // can start typing right after I send. Incoming voices start right after the
    // receive chime finishes playing.
    let typingDuration = estimateTypingDuration(item);
    let voiceLeadSec = 0;
    let holdDuration: number;

    const startTime = cursor;
    const actionStartTime = startTime + delay + MESSAGE_START_DELAY_SEC;
    let voiceStartTime: number;

    if (isMe && hasVoice) {
      typingDuration = voiceSec;
      const appearTimeCandidate = actionStartTime + typingDuration;
      voiceStartTime = actionStartTime;
      const remainingAfterSend = Math.max(0, voiceStartTime + voiceSec - appearTimeCandidate);
      holdDuration =
        typeof item.hold === 'number' && Number.isFinite(item.hold)
          ? clamp(item.hold, 0.1, 60)
          : remainingAfterSend > 0
          ? remainingAfterSend + voiceGapSec
          : Math.max(0.2, Math.min(voiceGapSec, 0.35));
    } else {
      voiceLeadSec = getVoiceLeadSec(isMe, sfxEnabled, options);
      holdDuration = estimateHoldDuration(item, voiceSec, voiceGapSec, voiceLeadSec);
      voiceStartTime = actionStartTime + typingDuration + voiceLeadSec;
    }

    const appearTime = actionStartTime + typingDuration;
    const endTime = appearTime + holdDuration;

    const ev: CompiledEvent = {
      id: `ev_${item.id}`,
      itemId: item.id,
      kind: 'message',
      startTime,
      actionStartTime,
      appearTime,
      voiceStartTime,
      voiceLeadSec,
      endTime,
      typingDuration,
      holdDuration,
      fromId: item.from,
      isMe,
      text: item.kind === 'text' ? item.text : undefined,
      image: item.kind === 'image' ? item.image : undefined,
      sfxEnabled,
      voiceDurationSec: voiceSec,
    };

    events.push(ev);
    byItemId[item.id] = ev;
    lastMessageItemId = item.id;
    if (isMe) {
      lastOutgoingItemId = item.id;
    }
    cursor = endTime;
  }

  const durationSeconds = events.length > 0 ? cursor + outroHoldSec : 0;

  return { events, durationSeconds, byItemId };
}

export function getEffectiveDurationSec(
  compiledDurationSec: number,
  videoEndSeconds: number | null | undefined
): number {
  if (
    typeof videoEndSeconds === 'number' &&
    Number.isFinite(videoEndSeconds) &&
    videoEndSeconds >= 0.5
  ) {
    return videoEndSeconds;
  }
  return compiledDurationSec;
}

/**
 * Deterministic underdamped spring curve mapped from elapsed seconds (0 -> 1 with slight overshoot).
 */
export function evaluateSpring(elapsedSec: number, stiffness = 280, damping = 22): number {
  if (elapsedSec <= 0) return 0;
  if (elapsedSec >= 1.5) return 1;

  const w0 = Math.sqrt(stiffness);
  const zeta = damping / (2 * w0);

  if (zeta < 1) {
    const wd = w0 * Math.sqrt(1 - zeta * zeta);
    const decay = Math.exp(-zeta * w0 * elapsedSec);
    return (
      1 -
      decay * (Math.cos(wd * elapsedSec) + (zeta / Math.sqrt(1 - zeta * zeta)) * Math.sin(wd * elapsedSec))
    );
  }

  // Critically damped fallback
  const decay = Math.exp(-w0 * elapsedSec);
  return 1 - decay * (1 + w0 * elapsedSec);
}

export function easeOutCubic(t: number): number {
  const c = clamp(t, 0, 1);
  return 1 - Math.pow(1 - c, 3);
}
