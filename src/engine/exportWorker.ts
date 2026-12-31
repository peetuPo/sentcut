/// <reference lib="webworker" />
import {
  ALL_FORMATS,
  AudioSample,
  AudioSampleSource,
  BlobSource,
  BufferTarget,
  CanvasSink,
  CanvasSource,
  Input,
  Mp4OutputFormat,
  Output,
  Quality,
  StreamTarget,
  canEncodeAudio,
  canEncodeVideo,
} from 'mediabunny';
import { registerAacEncoder } from '@mediabunny/aac-encoder';
import { compileTimeline, type CompiledTimeline } from './compiler.ts';
import { renderFrame } from './renderFrame.ts';
import type { ProjectRecord } from '../types/project.ts';

export type ExportQualityPreset = 'high' | 'standard' | 'draft';

export interface ExportWorkerRequest {
  type: 'start';
  project: ProjectRecord;
  compiled: CompiledTimeline;
  width: number;
  height: number;
  fps: 30 | 60;
  preset: ExportQualityPreset;
  backgroundBlob: Blob | null;
  outputFileHandle: FileSystemFileHandle | null;
  allowBufferTarget: boolean;
  imageAssets: Record<string, ImageBitmap>;
  audio: {
    channels: Float32Array[];
    sampleRate: number;
    numberOfChannels: number;
    frameCount: number;
  } | null;
}

export interface ExportWorkerCancelMessage {
  type: 'cancel';
}

export type ExportWorkerInbound = ExportWorkerRequest | ExportWorkerCancelMessage;

export type ExportWorkerPhase =
  | 'preparing'
  | 'rendering'
  | 'encoding-audio'
  | 'finalizing'
  | 'done'
  | 'error'
  | 'cancelled';

export interface ExportWorkerOutbound {
  type: 'progress' | 'done' | 'error' | 'cancelled';
  phase?: ExportWorkerPhase;
  currentFrame?: number;
  totalFrames?: number;
  percent?: number;
  etaSec?: number | null;
  usedAacFallback?: boolean;
  buffer?: ArrayBuffer;
  bytes?: number;
  durationSec?: number;
  error?: string;
}

let cancelRequested = false;

const PRESET_BITRATE: Record<ExportQualityPreset, { video: number; audio: number }> = {
  high: { video: 12_000_000, audio: 192_000 },
  standard: { video: 6_500_000, audio: 128_000 },
  draft: { video: 3_000_000, audio: 96_000 },
};

function post(msg: ExportWorkerOutbound, transfer?: Transferable[]): void {
  if (transfer && transfer.length > 0) {
    (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg, transfer);
  } else {
    (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg);
  }
}

function closeBitmaps(map: Record<string, ImageBitmap>): void {
  for (const bmp of Object.values(map)) {
    try {
      bmp.close();
    } catch {
      // ignore already closed
    }
  }
}

async function* getLoopedBackgroundCanvases(
  sink: CanvasSink,
  duration: number,
  totalFrames: number,
  frameDuration: number,
  startOffset: number,
  speed: number
) {
  let frameIndex = 0;

  while (frameIndex < totalFrames) {
    const cycle = Math.floor(
      (startOffset + frameIndex * frameDuration * speed) / duration
    );
    const timestamps = function* (): Generator<number> {
      while (frameIndex < totalFrames) {
        const rawTimestamp = startOffset + frameIndex * frameDuration * speed;
        const currentCycle = Math.floor(rawTimestamp / duration);
        if (currentCycle !== cycle) return;
        frameIndex++;
        yield Math.max(0, rawTimestamp - cycle * duration);
      }
    };

    for await (const frame of sink.canvasesAtTimestamps(timestamps())) {
      yield frame;
    }
  }
}

async function runWorkerExport(req: ExportWorkerRequest): Promise<void> {
  const { project, width, height, fps, preset, backgroundBlob, imageAssets, audio } = req;
  const compiled = req.compiled ?? compileTimeline(project.script);
  const durationSec = Math.max(0.1, compiled.durationSeconds);
  const totalFrames = Math.max(1, Math.ceil(durationSec * fps));
  const bitrates = PRESET_BITRATE[preset];

  let bgInput: Input | null = null;
  let bgSink: CanvasSink | null = null;
  let bgDuration = 0;
  let bgImageBitmap: ImageBitmap | null = null;
  let output: Output<Mp4OutputFormat, BufferTarget | StreamTarget> | null = null;

  try {
    post({
      type: 'progress',
      phase: 'preparing',
      currentFrame: 0,
      totalFrames,
      percent: 10,
      etaSec: null,
    });

    if (typeof OffscreenCanvas === 'undefined') {
      throw new Error('OffscreenCanvas is not supported in this browser.');
    }

    const canVideo = await canEncodeVideo('avc', {
      width,
      height,
      bitrate: bitrates.video,
    });
    if (!canVideo) {
      throw new Error(
        'This browser does not support H.264 MP4 encoding via WebCodecs. Try Chrome, Edge, or a recent Safari.'
      );
    }

    let usedAacFallback = false;
    if (audio) {
      const nativeAac = await canEncodeAudio('aac', {
        numberOfChannels: audio.numberOfChannels,
        sampleRate: audio.sampleRate,
        bitrate: bitrates.audio,
      });
      if (!nativeAac) {
        registerAacEncoder();
        usedAacFallback = true;
      }
    }

    // Prepare background media source (deterministic timestamp lookup via CanvasSink)
    if (backgroundBlob && !project.timeline.tracks.background.hidden) {
      if (backgroundBlob.type.startsWith('image/')) {
        bgImageBitmap = await createImageBitmap(backgroundBlob);
      } else if (backgroundBlob.type.startsWith('video/')) {
        bgInput = new Input({
          source: new BlobSource(backgroundBlob),
          formats: ALL_FORMATS,
        });
        const videoTrack = await bgInput.getPrimaryVideoTrack();
        if (!videoTrack) {
          throw new Error('The background video does not contain a decodable video track.');
        }
        if (!(await videoTrack.canDecode())) {
          throw new Error(
            `This browser cannot decode the background video codec (${videoTrack.codec}). Convert it to H.264 MP4 or VP8 WebM and try again.`
          );
        }
        bgDuration = await videoTrack.computeDuration();
        if (bgDuration <= 0) {
          throw new Error('The background video duration could not be read.');
        }
        bgSink = new CanvasSink(videoTrack, {
          poolSize: 2,
        });
      }
    }

    if (cancelRequested) {
      post({ type: 'cancelled', phase: 'cancelled' });
      return;
    }

    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Failed to create 2D context on OffscreenCanvas.');
    }

    let target: BufferTarget | StreamTarget;
    if (req.outputFileHandle) {
      try {
        target = new StreamTarget(await req.outputFileHandle.createWritable());
      } catch (error) {
        if (!req.allowBufferTarget) {
          const details = error instanceof Error ? error.message : String(error);
          throw new Error(`Could not open temporary export storage: ${details}`);
        }
        target = new BufferTarget();
      }
    } else {
      target = new BufferTarget();
    }
    output = new Output({
      format: new Mp4OutputFormat({ fastStart: false }),
      target,
    });

    const videoSource = new CanvasSource(canvas, {
      codec: 'avc',
      quality: new Quality({ bitrate: bitrates.video }),
      keyFrameInterval: 2,
    });
    output.addVideoTrack(videoSource, { frameRate: fps });

    let audioSource: AudioSampleSource | null = null;
    if (audio && audio.frameCount > 0 && audio.channels.length > 0) {
      audioSource = new AudioSampleSource({
        codec: 'aac',
        quality: new Quality({ bitrate: bitrates.audio }),
      });
      output.addAudioTrack(audioSource);
    }

    await output.start();

    const frameDuration = 1 / fps;
    const renderStartedAt = performance.now();
    const bgSpeed = Math.max(0.25, Math.min(2, project.settings.backgroundSpeed));
    const bgOffset = Math.max(0, project.settings.backgroundStartOffset);
    const bgLoop = project.settings.backgroundLoop;
    const backgroundTimestamps = function* (): Generator<number> {
      for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
        const timestamp = frameIdx * frameDuration;
        const targetRaw = bgOffset + timestamp * bgSpeed;
        yield Math.min(Math.max(0, bgDuration - 0.001), targetRaw);
      }
    };
    const sequentialBackgroundFrames =
      bgSink && !bgLoop && bgDuration > 0
        ? bgSink.canvasesAtTimestamps(backgroundTimestamps())
        : null;
    const loopedBackgroundFrames =
      bgSink && bgLoop && bgDuration > 0
        ? getLoopedBackgroundCanvases(
            bgSink,
            bgDuration,
            totalFrames,
            frameDuration,
            bgOffset,
            bgSpeed
          )
        : null;

    for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
      if (cancelRequested) {
        await output.cancel();
        post({ type: 'cancelled', phase: 'cancelled' });
        return;
      }

      const timestamp = frameIdx * frameDuration;
      let bgSource: CanvasImageSource | null = bgImageBitmap;

      if (bgSink && bgDuration > 0) {
        const targetRaw = bgOffset + timestamp * bgSpeed;
        const wrapped = sequentialBackgroundFrames
          ? (await sequentialBackgroundFrames.next()).value
          : loopedBackgroundFrames
            ? (await loopedBackgroundFrames.next()).value
            : await bgSink.getCanvas(targetRaw);
        if (wrapped) {
          bgSource = wrapped.canvas as unknown as CanvasImageSource;
        }
      }

      renderFrame(project, timestamp, ctx, {
        width,
        height,
        compiled,
        backgroundSource: bgSource,
        imageAssets,
      });

      await videoSource.add(timestamp, frameDuration);

      if (frameIdx === 0 || frameIdx === totalFrames - 1 || frameIdx % 4 === 0) {
        const elapsedSec = Math.max(0.001, (performance.now() - renderStartedAt) / 1000);
        const doneRatio = (frameIdx + 1) / totalFrames;
        const totalEstSec = elapsedSec / Math.max(0.01, doneRatio);
        const etaSec = Math.max(0, totalEstSec - elapsedSec);
        const percent = 12 + doneRatio * (audioSource ? 70 : 80);

        post({
          type: 'progress',
          phase: 'rendering',
          currentFrame: frameIdx + 1,
          totalFrames,
          percent,
          etaSec,
          usedAacFallback,
        });
      }
    }

    videoSource.close();

    // Feed pre-mixed planar stereo PCM audio in 4096-frame chunks
    if (audioSource && audio && audio.frameCount > 0) {
      post({
        type: 'progress',
        phase: 'encoding-audio',
        currentFrame: totalFrames,
        totalFrames,
        percent: 84,
        etaSec: null,
        usedAacFallback,
      });

      const chunkSize = 4096;
      const { channels, numberOfChannels, sampleRate, frameCount } = audio;

      for (let offset = 0; offset < frameCount; offset += chunkSize) {
        if (cancelRequested) {
          await output.cancel();
          post({ type: 'cancelled', phase: 'cancelled' });
          return;
        }
        const frames = Math.min(chunkSize, frameCount - offset);
        const planar = new Float32Array(frames * numberOfChannels);
        for (let ch = 0; ch < numberOfChannels; ch++) {
          const srcCh = channels[ch];
          if (srcCh) {
            planar.set(srcCh.subarray(offset, offset + frames), ch * frames);
          }
        }

        const sample = new AudioSample({
          data: planar,
          format: 'f32-planar',
          numberOfChannels,
          sampleRate,
          timestamp: offset / sampleRate,
        });

        try {
          await audioSource.add(sample);
        } finally {
          sample.close();
        }

        if (offset % (chunkSize * 32) === 0) {
          const audioRatio = Math.min(1, (offset + frames) / frameCount);
          post({
            type: 'progress',
            phase: 'encoding-audio',
            currentFrame: totalFrames,
            totalFrames,
            percent: 84 + audioRatio * 10,
            etaSec: null,
            usedAacFallback,
          });
        }
      }

      audioSource.close();
    }

    if (cancelRequested) {
      await output.cancel();
      post({ type: 'cancelled', phase: 'cancelled' });
      return;
    }

    post({
      type: 'progress',
      phase: 'finalizing',
      currentFrame: totalFrames,
      totalFrames,
      percent: 96,
      etaSec: null,
      usedAacFallback,
    });

    await output.finalize();
    const buffer = target instanceof BufferTarget ? target.buffer : null;
    const bytes = buffer?.byteLength ?? (await req.outputFileHandle?.getFile())?.size ?? 0;
    if (bytes === 0) {
      throw new Error('Export produced an empty MP4 file.');
    }

    post(
      {
        type: 'done',
        phase: 'done',
        currentFrame: totalFrames,
        totalFrames,
        percent: 100,
        etaSec: 0,
        usedAacFallback,
        buffer: buffer ?? undefined,
        bytes,
        durationSec,
      },
      buffer ? [buffer] : undefined
    );
  } catch (err) {
    if (output) {
      try {
        await output.cancel();
      } catch {
        // ignore cancel error after failure
      }
    }
    if (cancelRequested) {
      post({ type: 'cancelled', phase: 'cancelled' });
      return;
    }
    const message = err instanceof Error ? err.message : 'MP4 export failed.';
    post({
      type: 'error',
      phase: 'error',
      error: message,
    });
  } finally {
    if (bgImageBitmap) {
      try {
        bgImageBitmap.close();
      } catch {
        // ignore
      }
    }
    if (bgInput) {
      try {
        bgInput.dispose();
      } catch {
        // ignore
      }
    }
    closeBitmaps(imageAssets);
  }
}

self.onmessage = (event: MessageEvent<ExportWorkerInbound>) => {
  const msg = event.data;
  if (msg.type === 'cancel') {
    cancelRequested = true;
    return;
  }
  if (msg.type === 'start') {
    cancelRequested = false;
    void runWorkerExport(msg);
  }
};
