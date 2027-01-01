import { type CompiledTimeline } from './compiler.ts';
import {
  DEFAULT_RECEIVE_SOUND_URL,
  DEFAULT_SEND_SOUND_URL,
  soundEngine,
} from '../lib/audioEngine.ts';
import { mediaRepository } from '../lib/mediaStore.ts';
import type { MediaItem } from '../types/media.ts';
import type { ProjectRecord } from '../types/project.ts';

export const EXPORT_SAMPLE_RATE = 48_000;
export const EXPORT_CHANNELS = 2;

export interface OfflineAudioMixResult {
  channels: Float32Array[];
  sampleRate: number;
  numberOfChannels: number;
  frameCount: number;
  durationSec: number;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Export cancelled.', 'AbortError');
  }
}

async function fetchAndDecode(
  ctx: OfflineAudioContext,
  url: string,
  label: string,
  signal?: AbortSignal
): Promise<AudioBuffer> {
  try {
    const res = await fetch(url, { signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const arr = await res.arrayBuffer();
    return await ctx.decodeAudioData(arr);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    const details = err instanceof Error ? err.message : String(err);
    throw new Error(`Could not load or decode ${label}: ${details}`);
  }
}

function buildDuckingRanges(
  voiceClips: Array<{ startTime: number; duration: number }>
): Array<{ start: number; end: number }> {
  if (voiceClips.length === 0) return [];
  const sorted = voiceClips
    .map((c) => ({ start: c.startTime, end: c.startTime + c.duration }))
    .sort((a, b) => a.start - b.start);

  const merged: Array<{ start: number; end: number }> = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    const curr = sorted[i];
    const last = merged[merged.length - 1];
    // Bridge micro-gaps under 0.12s so music does not pump between consecutive lines
    if (curr.start <= last.end + 0.12) {
      last.end = Math.max(last.end, curr.end);
    } else {
      merged.push({ ...curr });
    }
  }
  return merged;
}

function applyMusicDuckingEnvelope(
  gainParam: AudioParam,
  clipStart: number,
  clipEnd: number,
  baseVolume: number,
  duckLevel: number,
  ranges: Array<{ start: number; end: number }>,
  playbackSpeed: number
): void {
  const clampedDuck = Math.max(0, Math.min(1, duckLevel));
  const duckedGain = baseVolume * clampedDuck;
  const attack = 0.06 / playbackSpeed;
  const release = 0.16 / playbackSpeed;

  // Evaluate starting level at clipStart
  const insideAtStart = ranges.some((r) => clipStart >= r.start && clipStart < r.end);
  gainParam.setValueAtTime(insideAtStart ? duckedGain : baseVolume, clipStart);

  for (const r of ranges) {
    if (r.end <= clipStart || r.start >= clipEnd) continue;

    if (r.start > clipStart) {
      const rampStart = Math.max(clipStart, r.start - attack);
      gainParam.setValueAtTime(baseVolume, rampStart);
      gainParam.linearRampToValueAtTime(duckedGain, Math.min(clipEnd, r.start));
    }

    if (r.end < clipEnd) {
      const rampEnd = Math.min(clipEnd, r.end + release);
      gainParam.setValueAtTime(duckedGain, Math.max(clipStart, r.end));
      gainParam.linearRampToValueAtTime(baseVolume, rampEnd);
    }
  }
}

/**
 * Renders the full project soundtrack (uploaded iPhone send/receive SFX,
 * voice clips, music with automatic ducking and fades, SFX clips, and optional
 * background video audio) offline at 48kHz stereo using OfflineAudioContext.
 */
export async function renderOfflineAudioMix(
  project: ProjectRecord,
  compiled: CompiledTimeline,
  mediaItems: MediaItem[],
  userMode: 'supabase' | 'local',
  backgroundBlob: Blob | null,
  playbackSpeed: number,
  outputDurationSec: number,
  signal?: AbortSignal
): Promise<OfflineAudioMixResult> {
  if (!Number.isFinite(playbackSpeed) || playbackSpeed < 1 || playbackSpeed > 3) {
    throw new RangeError('Export speed must be between 1× and 3×.');
  }
  const sourceDurationSec = Math.max(0.1, compiled.durationSeconds);
  const durationSec = Math.max(0.1, outputDurationSec);
  const frameCount = Math.max(1, Math.ceil(durationSec * EXPORT_SAMPLE_RATE));

  const OfflineCtx =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;
  if (!OfflineCtx) {
    throw new Error('OfflineAudioContext is not supported in this browser.');
  }

  const ctx = new OfflineCtx(EXPORT_CHANNELS, frameCount, EXPORT_SAMPLE_RATE);

  // Match live preview master compressor
  const masterComp = ctx.createDynamicsCompressor();
  masterComp.threshold.value = -8;
  masterComp.knee.value = 12;
  masterComp.ratio.value = 2.5;
  masterComp.attack.value = 0.003;
  masterComp.release.value = 0.12;
  masterComp.connect(ctx.destination);

  const tracks = project.timeline.tracks;
  const anySolo = Object.values(tracks).some((t) => t.solo);
  const isTrackAudible = (id: 'background' | 'music' | 'sfx' | 'voice'): boolean => {
    const t = tracks[id];
    return !t.muted && (!anySolo || t.solo);
  };

  // 1. Send & receive message SFX
  const sfxAudible = isTrackAudible('sfx');
  const needSend =
    sfxAudible &&
    project.settings.sendSfxVolume > 0 &&
    compiled.events.some((e) => e.kind === 'message' && e.sfxEnabled && e.isMe);
  const needReceive =
    sfxAudible &&
    project.settings.receiveSfxVolume > 0 &&
    compiled.events.some((e) => e.kind === 'message' && e.sfxEnabled && !e.isMe);

  const sendBuffer = needSend
    ? soundEngine.getActiveSoundBuffer('send') ??
      (await fetchAndDecode(ctx, DEFAULT_SEND_SOUND_URL, 'the send sound effect', signal))
    : null;
  throwIfAborted(signal);

  const receiveBuffer = needReceive
    ? soundEngine.getActiveSoundBuffer('receive') ??
      (await fetchAndDecode(ctx, DEFAULT_RECEIVE_SOUND_URL, 'the receive sound effect', signal))
    : null;
  throwIfAborted(signal);

  if (sfxAudible) {
    for (const ev of compiled.events) {
      if (ev.kind !== 'message' || !ev.sfxEnabled) continue;
      if (ev.appearTime < 0 || ev.appearTime >= sourceDurationSec) continue;
      const buf = ev.isMe ? sendBuffer : receiveBuffer;
      const vol = ev.isMe ? project.settings.sendSfxVolume : project.settings.receiveSfxVolume;
      if (!buf || vol <= 0) continue;

      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = playbackSpeed;
      const gain = ctx.createGain();
      gain.gain.value = vol;
      src.connect(gain);
      gain.connect(masterComp);
      src.start(ev.appearTime / playbackSpeed);
    }
  }

  // 2. Decode all unique timeline audio clip assets
  const mediaById = new Map(mediaItems.map((m) => [m.id, m]));
  const decodedByMediaId = new Map<string, AudioBuffer>();

  const activeClips = project.timeline.clips.filter(
    (c): c is typeof c & { trackId: 'music' | 'sfx' | 'voice' } =>
      c.trackId !== 'background' &&
      !c.muted &&
      c.volume > 0 &&
      c.mediaId !== null &&
      c.duration > 0 &&
      isTrackAudible(c.trackId)
  );

  for (const clip of activeClips) {
    throwIfAborted(signal);
    if (!clip.mediaId || decodedByMediaId.has(clip.mediaId)) continue;
    const item = mediaById.get(clip.mediaId);
    if (!item) {
      throw new Error(`Audio clip "${clip.name}" is missing from the media library.`);
    }
    const url = await mediaRepository.resolvePlaybackUrl(userMode, item);
    if (!url) {
      throw new Error(`Could not locate audio clip "${item.name}" in the media library.`);
    }
    const decoded = await fetchAndDecode(ctx, url, `audio clip "${item.name}"`, signal);
    decodedByMediaId.set(clip.mediaId, decoded);
  }

  const duckRanges = project.settings.musicDuckingEnabled
    ? buildDuckingRanges(
        activeClips
          .filter((c) => c.trackId === 'voice' && c.mediaId && decodedByMediaId.has(c.mediaId))
          .map((c) => {
            const startTime = Math.max(0, c.startTime);
            const endTime = Math.min(sourceDurationSec, c.startTime + c.duration);
            return {
              startTime: startTime / playbackSpeed,
              duration: Math.max(0, endTime - startTime) / playbackSpeed,
            };
          })
      )
    : [];

  // 3. Schedule voice, music, and SFX clips with fades & ducking
  for (const clip of activeClips) {
    if (!clip.mediaId) continue;
    const buffer = decodedByMediaId.get(clip.mediaId);
    if (!buffer) continue;
    const sourceClipStart = Math.max(0, clip.startTime);
    if (sourceClipStart >= sourceDurationSec) continue;
    const sourceClipEnd = Math.min(sourceDurationSec, clip.startTime + clip.duration);
    const sourcePlayDuration = sourceClipEnd - sourceClipStart;
    if (sourcePlayDuration <= 0.01) continue;
    const clipStart = sourceClipStart / playbackSpeed;
    const clipEnd = sourceClipEnd / playbackSpeed;
    const playDur = clipEnd - clipStart;

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = Boolean(clip.loop);
    src.playbackRate.value = playbackSpeed;

    const fadeGain = ctx.createGain();
    const fi = Math.min(
      playDur * 0.5,
      Math.max(0, clip.fadeIn ?? 0) / playbackSpeed
    );
    const fo = Math.min(
      playDur * 0.5,
      Math.max(0, clip.fadeOut ?? 0) / playbackSpeed
    );
    if (fi > 0) {
      fadeGain.gain.setValueAtTime(0, clipStart);
      fadeGain.gain.linearRampToValueAtTime(1, clipStart + fi);
    } else {
      fadeGain.gain.setValueAtTime(1, clipStart);
    }
    if (fo > 0) {
      fadeGain.gain.setValueAtTime(1, Math.max(clipStart + fi, clipEnd - fo));
      fadeGain.gain.linearRampToValueAtTime(0, clipEnd);
    }

    const levelGain = ctx.createGain();
    if (clip.trackId === 'music' && duckRanges.length > 0) {
      applyMusicDuckingEnvelope(
        levelGain.gain,
        clipStart,
        clipEnd,
        clip.volume,
        project.settings.musicDuckingLevel,
        duckRanges,
        playbackSpeed
      );
    } else {
      levelGain.gain.setValueAtTime(clip.volume, clipStart);
    }

    src.connect(fadeGain);
    fadeGain.connect(levelGain);
    levelGain.connect(masterComp);

    const offset =
      src.loop && buffer.duration > 0
        ? Math.max(0, clip.sourceOffset) % buffer.duration
        : Math.min(Math.max(0, buffer.duration - 0.01), Math.max(0, clip.sourceOffset));

    src.start(
      clipStart,
      offset,
      src.loop
        ? sourcePlayDuration
        : Math.min(sourcePlayDuration, Math.max(0.01, buffer.duration - offset))
    );
  }

  // 4. Optional background video audio track (when present & unmuted)
  const bgAudible = isTrackAudible('background') && !project.settings.backgroundMuted;
  if (bgAudible && backgroundBlob && backgroundBlob.type.startsWith('video/')) {
    throwIfAborted(signal);
    try {
      const arr = await backgroundBlob.arrayBuffer();
      const bgAudio = await ctx.decodeAudioData(arr);
      const src = ctx.createBufferSource();
      src.buffer = bgAudio;
      const backgroundSpeed = Math.max(0.25, Math.min(2, project.settings.backgroundSpeed));
      const sourcePlaybackRate = playbackSpeed * backgroundSpeed;
      src.playbackRate.value = sourcePlaybackRate;
      src.loop = project.settings.backgroundLoop;

      const bgGain = ctx.createGain();
      bgGain.gain.value = 1;
      src.connect(bgGain);
      bgGain.connect(masterComp);

      const startOffset =
        bgAudio.duration > 0
          ? project.settings.backgroundLoop
            ? Math.max(0, project.settings.backgroundStartOffset) % bgAudio.duration
            : Math.min(bgAudio.duration - 0.02, Math.max(0, project.settings.backgroundStartOffset))
          : 0;
      const sourceDuration = sourceDurationSec * backgroundSpeed;
      src.start(
        0,
        startOffset,
        src.loop
          ? durationSec * sourcePlaybackRate
          : Math.min(sourceDuration, Math.max(0.01, bgAudio.duration - startOffset))
      );
    } catch {
      // Background video may have no audio track or unsupported codec — skip silently
    }
  }

  throwIfAborted(signal);
  const rendered = await ctx.startRendering();
  throwIfAborted(signal);

  const channels: Float32Array[] = [];
  for (let ch = 0; ch < rendered.numberOfChannels; ch++) {
    channels.push(rendered.getChannelData(ch));
  }

  return {
    channels,
    sampleRate: rendered.sampleRate,
    numberOfChannels: rendered.numberOfChannels,
    frameCount: rendered.length,
    durationSec: rendered.duration,
  };
}
