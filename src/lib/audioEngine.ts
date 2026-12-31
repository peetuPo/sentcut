/**
 * Web Audio API sound engine for playback clock synchronization,
 * uploaded iPhone send/receive sound effects, custom SFX overrides,
 * real-time timeline audio clip playback with music ducking, and waveform peak extraction.
 */

import { assetUrl } from './paths.ts';

export const DEFAULT_SEND_SOUND_URL = assetUrl('assets/aistudio/iphone_send_sms_85b5760e.mp3');
export const DEFAULT_RECEIVE_SOUND_URL = assetUrl('assets/aistudio/iphone_receive_sms_9050bc7f.mp3');

interface ActiveClipNode {
  source: AudioBufferSourceNode;
  gain: GainNode;
}

class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterComp: DynamicsCompressorNode | null = null;

  private defaultSendBuffer: AudioBuffer | null = null;
  private defaultReceiveBuffer: AudioBuffer | null = null;
  private defaultLoadPromise: Promise<void> | null = null;

  private customSendBuffer: AudioBuffer | null = null;
  private customReceiveBuffer: AudioBuffer | null = null;
  private sendVolume = 0.7;
  private receiveVolume = 0.7;

  // Cached decoded buffers & waveform peaks keyed by mediaId
  private mediaBuffers = new Map<string, AudioBuffer>();
  private mediaPeaks = new Map<string, number[]>();
  private activeClipNodes = new Map<string, ActiveClipNode>();

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -8;
      comp.knee.value = 12;
      comp.ratio.value = 2.5;
      comp.attack.value = 0.003;
      comp.release.value = 0.12;
      comp.connect(ctx.destination);
      this.masterComp = comp;
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    this.preloadDefaults();
    return this.ctx;
  }

  private preloadDefaults(): void {
    if (this.defaultLoadPromise || typeof window === 'undefined') return;
    const ctx = this.ctx;
    if (!ctx) return;

    this.defaultLoadPromise = Promise.all([
      fetch(DEFAULT_SEND_SOUND_URL)
        .then((r) => (r.ok ? r.arrayBuffer() : null))
        .then((buf) => (buf ? ctx.decodeAudioData(buf) : null))
        .then((decoded) => {
          if (decoded) this.defaultSendBuffer = decoded;
        })
        .catch(() => {
          // Will retry lazily via HTMLAudio fallback
        }),
      fetch(DEFAULT_RECEIVE_SOUND_URL)
        .then((r) => (r.ok ? r.arrayBuffer() : null))
        .then((buf) => (buf ? ctx.decodeAudioData(buf) : null))
        .then((decoded) => {
          if (decoded) this.defaultReceiveBuffer = decoded;
        })
        .catch(() => {
          // Will retry lazily via HTMLAudio fallback
        }),
    ]).then(() => undefined);
  }

  get currentTime(): number {
    return this.ctx ? this.ctx.currentTime : performance.now() / 1000;
  }

  resume(): void {
    this.ensureContext();
  }

  setSendVolume(volume: number): void {
    this.sendVolume = Math.max(0, Math.min(1, volume));
  }

  setReceiveVolume(volume: number): void {
    this.receiveVolume = Math.max(0, Math.min(1, volume));
  }

  async loadCustomSound(kind: 'send' | 'receive', file: File): Promise<string> {
    const ctx = this.ensureContext();
    if (!ctx) throw new Error('Web Audio API is unavailable in this browser.');
    const arrayBuffer = await file.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arrayBuffer);
    if (kind === 'send') {
      this.customSendBuffer = decoded;
    } else {
      this.customReceiveBuffer = decoded;
    }
    return file.name;
  }

  clearCustomSound(kind: 'send' | 'receive'): void {
    if (kind === 'send') {
      this.customSendBuffer = null;
    } else {
      this.customReceiveBuffer = null;
    }
  }

  getActiveSoundBuffer(kind: 'send' | 'receive'): AudioBuffer | null {
    return kind === 'send'
      ? this.customSendBuffer ?? this.defaultSendBuffer
      : this.customReceiveBuffer ?? this.defaultReceiveBuffer;
  }

  private playBufferOrFallback(
    ctx: AudioContext,
    buffer: AudioBuffer | null,
    fallbackUrl: string,
    volume: number
  ): void {
    if (buffer) {
      const src = ctx.createBufferSource();
      const gain = ctx.createGain();
      src.buffer = buffer;
      gain.gain.value = volume;
      src.connect(gain);
      gain.connect(this.masterComp ?? ctx.destination);
      src.start();
      return;
    }

    const audio = new Audio(fallbackUrl);
    audio.volume = volume;
    void audio.play().catch(() => {
      // Autoplay blocked until user interaction
    });
  }

  playSend(muted = false): void {
    if (muted || this.sendVolume <= 0) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    this.playBufferOrFallback(
      ctx,
      this.customSendBuffer ?? this.defaultSendBuffer,
      DEFAULT_SEND_SOUND_URL,
      this.sendVolume
    );
  }

  playReceive(muted = false): void {
    if (muted || this.receiveVolume <= 0) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    this.playBufferOrFallback(
      ctx,
      this.customReceiveBuffer ?? this.defaultReceiveBuffer,
      DEFAULT_RECEIVE_SOUND_URL,
      this.receiveVolume
    );
  }

  /**
   * Decodes and caches an audio buffer for a media asset URL and returns normalized waveform peaks.
   */
  async loadMediaAudio(
    mediaId: string,
    url: string,
    peakCount = 240
  ): Promise<{ buffer: AudioBuffer; peaks: number[] } | null> {
    const existingBuf = this.mediaBuffers.get(mediaId);
    const existingPeaks = this.mediaPeaks.get(mediaId);
    if (existingBuf && existingPeaks) {
      return { buffer: existingBuf, peaks: existingPeaks };
    }

    const ctx = this.ensureContext();
    if (!ctx) return null;

    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      const arr = await res.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arr);
      const peaks = extractPeaks(decoded, peakCount);
      this.mediaBuffers.set(mediaId, decoded);
      this.mediaPeaks.set(mediaId, peaks);
      return { buffer: decoded, peaks };
    } catch {
      return null;
    }
  }

  getCachedPeaks(mediaId: string): number[] | null {
    return this.mediaPeaks.get(mediaId) ?? null;
  }

  /**
   * Syncs active timeline audio clips (music / sfx / voice) with the current playhead,
   * smoothly ducking music tracks whenever a voice clip is active.
   */
  syncClips(
    clips: Array<{
      id: string;
      trackId: 'music' | 'sfx' | 'voice';
      mediaId: string | null;
      startTime: number;
      duration: number;
      sourceOffset: number;
      volume: number;
      fadeIn?: number;
      fadeOut?: number;
      loop?: boolean;
      muted: boolean;
    }>,
    playheadSeconds: number,
    isPlaying: boolean,
    ducking?: { enabled: boolean; level: number }
  ): void {
    const ctx = this.ctx;
    if (!isPlaying || !ctx) {
      this.stopAllClips();
      return;
    }

    const voiceActiveNow = clips.some(
      (c) =>
        c.trackId === 'voice' &&
        !c.muted &&
        c.volume > 0 &&
        c.mediaId !== null &&
        playheadSeconds >= c.startTime &&
        playheadSeconds < c.startTime + c.duration
    );

    const shouldPlayIds = new Set<string>();
    const now = ctx.currentTime;

    for (const clip of clips) {
      if (clip.muted || !clip.mediaId || clip.volume <= 0) continue;
      const clipEnd = clip.startTime + clip.duration;
      if (playheadSeconds < clip.startTime || playheadSeconds >= clipEnd) continue;

      const buffer = this.mediaBuffers.get(clip.mediaId);
      if (!buffer) continue;

      shouldPlayIds.add(clip.id);
      const localTime = playheadSeconds - clip.startTime;
      const remaining = Math.max(0.01, clip.duration - localTime);

      // Envelope gain including fades + automatic music ducking under voices
      let env = clip.volume;
      const fi = clip.fadeIn ?? 0;
      const fo = clip.fadeOut ?? 0;
      if (fi > 0 && localTime < fi) {
        env *= Math.max(0, localTime / fi);
      }
      if (fo > 0 && remaining < fo) {
        env *= Math.max(0, remaining / fo);
      }
      if (clip.trackId === 'music' && ducking?.enabled && voiceActiveNow) {
        env *= Math.max(0, Math.min(1, ducking.level));
      }

      const active = this.activeClipNodes.get(clip.id);
      if (active) {
        const tau = clip.trackId === 'music' && voiceActiveNow ? 0.06 : 0.16;
        active.gain.gain.setTargetAtTime(env, now, tau);
        continue;
      }

      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = Boolean(clip.loop);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(env, now);

      src.connect(gain);
      gain.connect(this.masterComp ?? ctx.destination);

      const rawOffset = clip.sourceOffset + localTime;
      const offset =
        src.loop && buffer.duration > 0
          ? rawOffset % buffer.duration
          : Math.min(Math.max(0, buffer.duration - 0.02), Math.max(0, rawOffset));

      try {
        src.start(
          now,
          offset,
          src.loop ? remaining : Math.min(remaining, Math.max(0.01, buffer.duration - offset))
        );
      } catch {
        continue;
      }

      src.onended = () => {
        const curr = this.activeClipNodes.get(clip.id);
        if (curr && curr.source === src) {
          this.activeClipNodes.delete(clip.id);
        }
      };

      this.activeClipNodes.set(clip.id, { source: src, gain });
    }

    for (const [id, node] of this.activeClipNodes.entries()) {
      if (!shouldPlayIds.has(id)) {
        try {
          node.source.stop();
          node.source.disconnect();
          node.gain.disconnect();
        } catch {
          // already stopped
        }
        this.activeClipNodes.delete(id);
      }
    }
  }

  stopAllClips(): void {
    for (const [, node] of this.activeClipNodes.entries()) {
      try {
        node.source.stop();
        node.source.disconnect();
        node.gain.disconnect();
      } catch {
        // already stopped
      }
    }
    this.activeClipNodes.clear();
  }
}

function extractPeaks(buffer: AudioBuffer, peakCount: number): number[] {
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
  const total = ch0.length;
  if (total === 0) return [];
  const step = Math.max(1, Math.floor(total / peakCount));
  const peaks: number[] = new Array(peakCount);
  let maxVal = 0.001;

  for (let i = 0; i < peakCount; i++) {
    const start = i * step;
    const end = Math.min(total, start + step);
    let peak = 0;
    for (let j = start; j < end; j += Math.max(1, Math.floor(step / 16))) {
      const s = ch1 ? (Math.abs(ch0[j]) + Math.abs(ch1[j])) * 0.5 : Math.abs(ch0[j]);
      if (s > peak) peak = s;
    }
    peaks[i] = peak;
    if (peak > maxVal) maxVal = peak;
  }

  return peaks.map((p) => Math.min(1, p / maxVal));
}

export const soundEngine = new SoundEngine();
