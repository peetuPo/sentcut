import { ALL_FORMATS, BlobSource, Input, canEncodeAudio, canEncodeVideo } from 'mediabunny';
import { compileTimeline, getEffectiveDurationSec } from './compiler.ts';
import type {
  ExportQualityPreset,
  ExportWorkerOutbound,
  ExportWorkerPhase,
  ExportWorkerRequest,
} from './exportWorker.ts';
import {
  EXPORT_CHANNELS,
  EXPORT_SAMPLE_RATE,
  renderOfflineAudioMix,
} from './offlineAudioMix.ts';
import { mediaRepository } from '../lib/mediaStore.ts';
import { getCompileOptionsForProject, realignVoiceClips } from '../lib/voiceUtils.ts';
import type { MediaItem } from '../types/media.ts';
import type { ProjectRecord } from '../types/project.ts';

export type { ExportQualityPreset, ExportWorkerPhase };

export interface ExportOptions {
  fps: 30 | 60;
  speed: number;
  preset: ExportQualityPreset;
  includeAudio: boolean;
}

export interface ExportSupportInfo {
  webCodecs: boolean;
  offscreenCanvas: boolean;
  h264: boolean;
  aacNative: boolean;
  aacFallbackAvailable: boolean;
}

export interface ExportProgress {
  phase: ExportWorkerPhase | 'mixing-audio';
  percent: number;
  currentFrame: number;
  totalFrames: number;
  etaSec: number | null;
  usedAacFallback: boolean;
  usedSoftwareVideoFallback: boolean;
}

export interface ExportResult {
  blob: Blob;
  fileName: string;
  sizeBytes: number;
  durationSec: number;
  usedAacFallback: boolean;
  usedSoftwareVideoFallback: boolean;
  dispose?: () => Promise<void>;
}

interface TemporaryExportFile {
  directory: FileSystemDirectoryHandle;
  fileName: string;
  handle: FileSystemFileHandle;
}

function closeImageAssets(imageAssets: Record<string, ImageBitmap>): void {
  for (const bitmap of Object.values(imageAssets)) bitmap.close();
}

const PRESET_DIMENSIONS: Record<ExportQualityPreset, { width: number; height: number }> = {
  high: { width: 1080, height: 1920 },
  standard: { width: 1080, height: 1920 },
  draft: { width: 720, height: 1280 },
};

const PRESET_BITRATE_EST_BPS: Record<ExportQualityPreset, number> = {
  high: 12_200_000,
  standard: 6_630_000,
  draft: 3_100_000,
};

const MAX_BUFFERED_EXPORT_BYTES = 128 * 1024 * 1024;

export function getExportDimensions(preset: ExportQualityPreset): { width: number; height: number } {
  return PRESET_DIMENSIONS[preset];
}

export function estimateExportBytes(durationSec: number, preset: ExportQualityPreset): number {
  return Math.max(0, Math.round((durationSec * PRESET_BITRATE_EST_BPS[preset]) / 8));
}

export function sanitizeExportFilename(title: string): string {
  const cleaned = title
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .trim()
    .replace(/\s+/g, '-')
    .toLowerCase();
  return `${cleaned || 'video'}.mp4`;
}

async function createTemporaryExportFile(): Promise<TemporaryExportFile | null> {
  if (typeof navigator === 'undefined' || typeof navigator.storage?.getDirectory !== 'function') {
    return null;
  }

  try {
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle('messaging-video-studio-exports', {
      create: true,
    });
    const fileName = `export-${crypto.randomUUID()}.mp4`;
    const handle = await directory.getFileHandle(fileName, { create: true });
    return { directory, fileName, handle };
  } catch (error) {
    const details = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not prepare temporary export storage: ${details}`);
  }
}

async function removeTemporaryExportFile(file: TemporaryExportFile | null): Promise<void> {
  if (!file) return;
  try {
    await file.directory.removeEntry(file.fileName);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotFoundError') return;
    console.error('Failed to remove temporary export file.', error);
  }
}

export async function checkExportSupport(
  preset: ExportQualityPreset = 'standard',
  fps: 30 | 60 = 30
): Promise<ExportSupportInfo> {
  const webCodecs =
    typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';
  const offscreenCanvas = typeof OffscreenCanvas !== 'undefined';
  if (!webCodecs || !offscreenCanvas) {
    return {
      webCodecs,
      offscreenCanvas,
      h264: false,
      aacNative: false,
      aacFallbackAvailable: true,
    };
  }

  const dims = getExportDimensions(preset);
  const h264 = await canEncodeVideo('avc', {
    width: dims.width,
    height: dims.height,
    bitrate: preset === 'high' ? 12_000_000 : preset === 'standard' ? 6_500_000 : 3_000_000,
    frameRate: fps,
  }).catch(() => false);

  const aacNative = await canEncodeAudio('aac', {
    numberOfChannels: EXPORT_CHANNELS,
    sampleRate: EXPORT_SAMPLE_RATE,
    bitrate: 128_000,
  }).catch(() => false);

  return {
    webCodecs,
    offscreenCanvas,
    h264,
    aacNative,
    aacFallbackAvailable: true,
  };
}

async function resolveMediaBlob(
  userMode: 'supabase' | 'local',
  item: MediaItem,
  signal?: AbortSignal
): Promise<Blob> {
  let url = await mediaRepository.resolvePlaybackUrl(userMode, item);
  if (!url) {
    throw new Error(`Could not locate "${item.name}" in the media library.`);
  }
  let res = await fetch(url, { signal });
  if (
    (res.status === 401 || res.status === 403) &&
    (item.storageMode ?? userMode) === 'supabase'
  ) {
    url = await mediaRepository.resolvePlaybackUrl(userMode, item, { forceRefresh: true });
    if (url) res = await fetch(url, { signal });
  }
  if (!res.ok) {
    throw new Error(`Could not load "${item.name}" from the media library (HTTP ${res.status}).`);
  }
  const blob = await res.blob();
  if (item.mime && (!blob.type || blob.type === 'application/octet-stream')) {
    return new Blob([blob], { type: item.mime });
  }
  return blob;
}

async function verifyExportBlob(
  blob: Blob,
  expectedDurationSec: number,
  fps: number,
  includeAudio: boolean
): Promise<void> {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  try {
    if (!(await input.canRead())) {
      throw new Error('The exported MP4 could not be parsed; no download was kept.');
    }

    const videoTrack = await input.getPrimaryVideoTrack();
    if (!videoTrack) {
      throw new Error('The exported MP4 has no video track; no download was kept.');
    }
    const videoDuration = await videoTrack.computeDuration();
    const toleranceSec = Math.max(0.1, 2 / fps);
    if (
      !Number.isFinite(videoDuration) ||
      Math.abs(videoDuration - expectedDurationSec) > toleranceSec
    ) {
      throw new Error(
        `The exported video track is incomplete (${videoDuration.toFixed(2)}s; expected ${expectedDurationSec.toFixed(2)}s).`
      );
    }

    if (includeAudio) {
      const audioTrack = await input.getPrimaryAudioTrack();
      if (!audioTrack) {
        throw new Error('The exported MP4 has no audio track; no download was kept.');
      }
      const audioDuration = await audioTrack.computeDuration();
      if (
        !Number.isFinite(audioDuration) ||
        audioDuration + 0.05 < expectedDurationSec
      ) {
        throw new Error(
          `The exported audio track is incomplete (${audioDuration.toFixed(2)}s; expected ${expectedDurationSec.toFixed(2)}s).`
        );
      }
    }
  } finally {
    input.dispose();
  }
}

export async function runExport(
  project: ProjectRecord,
  mediaItems: MediaItem[],
  userMode: 'supabase' | 'local',
  options: ExportOptions,
  onProgress: (progress: ExportProgress) => void,
  signal?: AbortSignal
): Promise<ExportResult> {
  if (signal?.aborted) {
    throw new DOMException('Export cancelled.', 'AbortError');
  }
  if (!Number.isFinite(options.speed) || options.speed < 1 || options.speed > 3) {
    throw new RangeError('Export speed must be between 1× and 3×.');
  }

  // Ensure fonts are settled before rendering
  if (typeof document !== 'undefined' && document.fonts) {
    await document.fonts.ready;
  }

  // Always export with voice clips deterministically aligned after SFX chimes
  const alignedProject: ProjectRecord = {
    ...project,
    timeline: realignVoiceClips(project.script, project.settings, project.timeline),
  };

  const compiled = compileTimeline(
    alignedProject.script,
    getCompileOptionsForProject(alignedProject.settings, alignedProject.timeline)
  );
  const exportDurationSec = getEffectiveDurationSec(
    compiled.durationSeconds,
    alignedProject.settings.videoEndSeconds
  );
  const exportCompiled =
    exportDurationSec === compiled.durationSeconds
      ? compiled
      : { ...compiled, durationSeconds: exportDurationSec };

  if (exportCompiled.durationSeconds <= 0) {
    throw new Error('Add at least one message to your script before exporting.');
  }

  const dims = getExportDimensions(options.preset);
  const sourceDurationSec = Math.max(0.1, exportCompiled.durationSeconds);
  const totalFrames = Math.max(
    1,
    Math.ceil((sourceDurationSec / options.speed) * options.fps)
  );
  const outputDurationSec = totalFrames / options.fps;

  onProgress({
    phase: 'preparing',
    percent: 2,
    currentFrame: 0,
    totalFrames,
    etaSec: null,
    usedAacFallback: false,
    usedSoftwareVideoFallback: false,
  });

  // Resolve background blob
  let backgroundBlob: Blob | null = null;
  if (project.settings.backgroundMediaId && !project.timeline.tracks.background.hidden) {
    const bgItem = mediaItems.find((m) => m.id === project.settings.backgroundMediaId);
    if (!bgItem) throw new Error('The selected background media is missing from the media library.');
    backgroundBlob = await resolveMediaBlob(userMode, bgItem, signal);
  }

  // Resolve image message bubbles into transferable ImageBitmaps
  const imageAssets: Record<string, ImageBitmap> = {};
  const imageRefs = new Set<string>();
  for (const item of project.script.timeline) {
    if (item.kind === 'image' && item.image.startsWith('asset:')) {
      imageRefs.add(item.image);
    }
  }
  for (const ref of imageRefs) {
    if (signal?.aborted) {
      closeImageAssets(imageAssets);
      throw new DOMException('Export cancelled.', 'AbortError');
    }
    const targetName = ref.slice('asset:'.length).toLowerCase();
    const found = mediaItems.find((m) => {
      if (m.kind !== 'image') return false;
      const lower = m.name.toLowerCase();
      return lower === targetName || lower.replace(/\.[^.]+$/, '') === targetName;
    });
    if (!found) {
      closeImageAssets(imageAssets);
      throw new Error(`Could not find the image "${targetName}" in the media library.`);
    }
    let blob: Blob;
    try {
      blob = await resolveMediaBlob(userMode, found, signal);
    } catch (error) {
      closeImageAssets(imageAssets);
      throw error;
    }
    try {
      imageAssets[ref] = await createImageBitmap(blob);
    } catch (error) {
      closeImageAssets(imageAssets);
      const details = error instanceof Error ? error.message : String(error);
      throw new Error(`Could not decode image "${found.name}": ${details}`);
    }
  }

  // Mix full soundtrack offline
  let mixedAudio: ExportWorkerRequest['audio'] = null;
  if (options.includeAudio) {
    onProgress({
      phase: 'mixing-audio',
      percent: 6,
      currentFrame: 0,
      totalFrames,
      etaSec: null,
      usedAacFallback: false,
      usedSoftwareVideoFallback: false,
    });
    let mix;
    try {
      mix = await renderOfflineAudioMix(
        alignedProject,
        exportCompiled,
        mediaItems,
        userMode,
        backgroundBlob,
        options.speed,
        outputDurationSec,
        signal
      );
    } catch (error) {
      closeImageAssets(imageAssets);
      throw error;
    }
    mixedAudio = {
      channels: mix.channels,
      sampleRate: mix.sampleRate,
      numberOfChannels: mix.numberOfChannels,
      frameCount: mix.frameCount,
    };
  }

  if (signal?.aborted) {
    closeImageAssets(imageAssets);
    throw new DOMException('Export cancelled.', 'AbortError');
  }

  let temporaryFile: TemporaryExportFile | null;
  try {
    temporaryFile = await createTemporaryExportFile();
  } catch {
    temporaryFile = null;
  }
  if (
    !temporaryFile &&
    estimateExportBytes(outputDurationSec, options.preset) > MAX_BUFFERED_EXPORT_BYTES
  ) {
    closeImageAssets(imageAssets);
    throw new Error(
      'Temporary export storage is unavailable, and this video is too large to safely export in memory. Allow browser storage access and try again.'
    );
  }
  if (signal?.aborted) {
    closeImageAssets(imageAssets);
    await removeTemporaryExportFile(temporaryFile);
    throw new DOMException('Export cancelled.', 'AbortError');
  }

  let retainTemporaryFile = false;
  const exportPromise = new Promise<ExportResult>((resolve, reject) => {
    const worker = new Worker(new URL('./exportWorker.ts', import.meta.url), {
      type: 'module',
    });

    let settled = false;
    let usedAacFallback = false;
    let usedSoftwareVideoFallback = false;

    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
      worker.terminate();
    };

    const onAbort = () => {
      worker.postMessage({ type: 'cancel' });
      // Give worker a brief window to cancel gracefully, then hard-terminate
      window.setTimeout(() => {
        if (!settled) {
          settled = true;
          cleanup();
          reject(new DOMException('Export cancelled.', 'AbortError'));
        }
      }, 400);
    };

    signal?.addEventListener('abort', onAbort);

    worker.onmessage = (event: MessageEvent<ExportWorkerOutbound>) => {
      const msg = event.data;
      if (typeof msg.usedAacFallback === 'boolean') {
        usedAacFallback = msg.usedAacFallback;
      }
      if (typeof msg.usedSoftwareVideoFallback === 'boolean') {
        usedSoftwareVideoFallback = msg.usedSoftwareVideoFallback;
      }

      if (msg.type === 'progress') {
        onProgress({
          phase: msg.phase ?? 'rendering',
          percent: msg.percent ?? 0,
          currentFrame: msg.currentFrame ?? 0,
          totalFrames: msg.totalFrames ?? totalFrames,
          etaSec: msg.etaSec ?? null,
          usedAacFallback,
          usedSoftwareVideoFallback,
        });
        return;
      }

      if (msg.type === 'done' && (msg.buffer || temporaryFile)) {
        if (settled) return;
        settled = true;
        cleanup();
        void (async () => {
          try {
            const outputFile = temporaryFile;
            const blob = msg.buffer
              ? new Blob([msg.buffer], { type: 'video/mp4' })
              : new Blob([await outputFile!.handle.getFile()], { type: 'video/mp4' });
            if (blob.size === 0) {
              throw new Error('Export produced an empty MP4 file.');
            }
            await verifyExportBlob(
              blob,
              msg.durationSec ?? outputDurationSec,
              options.fps,
              options.includeAudio
            );
            const retainedFile = msg.buffer ? null : outputFile;
            retainTemporaryFile = Boolean(retainedFile);
            resolve({
              blob,
              fileName: sanitizeExportFilename(project.title),
              sizeBytes: msg.bytes ?? blob.size,
              durationSec: msg.durationSec ?? outputDurationSec,
              usedAacFallback,
              usedSoftwareVideoFallback,
              dispose: retainedFile ? () => removeTemporaryExportFile(retainedFile) : undefined,
            });
          } catch (error) {
            reject(error instanceof Error ? error : new Error('Could not read the exported MP4 file.'));
          }
        })();
        return;
      }

      if (msg.type === 'cancelled') {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new DOMException('Export cancelled.', 'AbortError'));
        return;
      }

      if (msg.type === 'error') {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(msg.error || 'MP4 export failed.'));
      }
    };

    worker.onerror = (event) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(event.message || 'Export worker crashed unexpectedly.'));
    };

    const transfer: Transferable[] = [...Object.values(imageAssets)];
    if (mixedAudio) {
      for (const ch of mixedAudio.channels) {
        transfer.push(ch.buffer);
      }
    }

    const req: ExportWorkerRequest = {
      type: 'start',
      project: alignedProject,
      compiled: exportCompiled,
      width: dims.width,
      height: dims.height,
      fps: options.fps,
      preset: options.preset,
      speed: options.speed,
      backgroundBlob,
      outputFileHandle: temporaryFile?.handle ?? null,
      allowBufferTarget:
        estimateExportBytes(outputDurationSec, options.preset) <=
        MAX_BUFFERED_EXPORT_BYTES,
      imageAssets,
      audio: mixedAudio,
    };

    worker.postMessage(req, transfer);
  });
  try {
    return await exportPromise;
  } finally {
    if (!retainTemporaryFile) {
      await removeTemporaryExportFile(temporaryFile);
    }
  }
}

export function triggerDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
