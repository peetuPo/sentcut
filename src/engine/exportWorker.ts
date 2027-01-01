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
  speed: number;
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
  | 'retrying'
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
  usedSoftwareVideoFallback?: boolean;
}

let cancelRequested = false;
let progressOffset = 0;
let progressScale = 1;
let lastProgressPercent = 0;
let usedSoftwareVideoFallback = false;

class FrameEncodingError extends Error {
  constructor(
    message: string,
    readonly isUnexpectedFrameFormat: boolean
  ) {
    super(message);
    this.name = 'Error';
  }
}

class ExportAttemptError extends Error {
  constructor(
    message: string,
    readonly canRetryWithSoftware: boolean
  ) {
    super(message);
  }
}

const PRESET_BITRATE: Record<ExportQualityPreset, { video: number; audio: number }> = {
  high: { video: 12_000_000, audio: 192_000 },
  standard: { video: 6_500_000, audio: 128_000 },
  draft: { video: 3_000_000, audio: 96_000 },
};

function post(msg: ExportWorkerOutbound, transfer?: Transferable[]): void {
  let outbound = msg;
  if (msg.type === 'progress') {
    if (msg.phase === 'retrying') {
      outbound = { ...msg, usedSoftwareVideoFallback };
    } else if (typeof msg.percent === 'number') {
      const percent = Math.max(0, Math.min(100, progressOffset + msg.percent * progressScale));
      lastProgressPercent = percent;
      outbound = { ...msg, percent, usedSoftwareVideoFallback };
    }
  } else if (msg.type === 'done') {
    outbound = { ...msg, percent: 100, usedSoftwareVideoFallback };
  } else if (msg.type === 'error') {
    outbound = { ...msg, usedSoftwareVideoFallback };
  }

  if (transfer && transfer.length > 0) {
    (self as unknown as DedicatedWorkerGlobalScope).postMessage(outbound, transfer);
  } else {
    (self as unknown as DedicatedWorkerGlobalScope).postMessage(outbound);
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

async function runWorkerExportAttempt(
  req: ExportWorkerRequest,
  hardwareAcceleration?: 'prefer-software'
): Promise<void> {
  const { project, width, height, fps, speed, preset, backgroundBlob, imageAssets, audio } = req;
  if (!Number.isFinite(speed) || speed < 1 || speed > 3) {
    throw new RangeError('Export speed must be between 1× and 3×.');
  }
  const compiled = req.compiled ?? compileTimeline(project.script);
  const sourceDurationSec = Math.max(0.1, compiled.durationSeconds);
  const totalFrames = Math.max(1, Math.ceil((sourceDurationSec / speed) * fps));
  const durationSec = totalFrames / fps;
  const bitrates = PRESET_BITRATE[preset];
  let currentPhase: ExportWorkerPhase = 'preparing';
  let currentFrame = 0;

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

    let encodedVideoPackets = 0;
    const videoSource = new CanvasSource(canvas, {
      codec: 'avc',
      quality: new Quality({ bitrate: bitrates.video }),
      keyFrameInterval: 2,
      hardwareAcceleration,
      onEncodedPacket: () => {
        encodedVideoPackets++;
      },
    });
    output.addVideoTrack(videoSource, { frameRate: fps });

    let audioSource: AudioSampleSource | null = null;
    let encodedAudioPackets = 0;
    if (audio && audio.frameCount > 0 && audio.channels.length > 0) {
      audioSource = new AudioSampleSource({
        codec: 'aac',
        quality: new Quality({ bitrate: bitrates.audio }),
        onEncodedPacket: () => {
          encodedAudioPackets++;
        },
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
        const sourceTimestamp = Math.min(sourceDurationSec, frameIdx * frameDuration * speed);
        const targetRaw = bgOffset + sourceTimestamp * bgSpeed;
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
            bgSpeed * speed
          )
        : null;

    currentPhase = 'rendering';
    for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
        currentFrame = frameIdx + 1;
      if (cancelRequested) {
        await output.cancel();
        post({ type: 'cancelled', phase: 'cancelled' });
        return;
      }

      const timestamp = frameIdx * frameDuration;
      const sourceTimestamp = Math.min(sourceDurationSec, timestamp * speed);
      let bgSource: CanvasImageSource | null = bgImageBitmap;

      if (bgSink && bgDuration > 0) {
        const targetRaw = bgOffset + sourceTimestamp * bgSpeed;
        const wrapped = sequentialBackgroundFrames
          ? (await sequentialBackgroundFrames.next()).value
          : loopedBackgroundFrames
            ? (await loopedBackgroundFrames.next()).value
            : await bgSink.getCanvas(targetRaw);
        if (wrapped) {
          bgSource = wrapped.canvas as unknown as CanvasImageSource;
        }
      }

      renderFrame(project, sourceTimestamp, ctx, {
        width,
        height,
        compiled,
        backgroundSource: bgSource,
        imageAssets,
      });

      try {
        await videoSource.add(timestamp, frameDuration);
      } catch (error) {
        const details = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
        throw new FrameEncodingError(
          `Could not encode frame ${frameIdx + 1}/${totalFrames} at ${timestamp.toFixed(3)}s (${width}×${height} @ ${fps} fps): ${details}`,
          /unexpected frame format/i.test(details)
        );
      }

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
      currentPhase = 'encoding-audio';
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
      if (
        !Number.isInteger(frameCount) ||
        frameCount <= 0 ||
        !Number.isInteger(numberOfChannels) ||
        numberOfChannels <= 0 ||
        channels.length < numberOfChannels ||
        channels.slice(0, numberOfChannels).some((channel) => channel.length < frameCount)
      ) {
        throw new Error('The rendered audio mix is incomplete; the export was stopped.');
      }

      let submittedAudioFrames = 0;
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
          submittedAudioFrames += frames;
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
      if (submittedAudioFrames !== frameCount) {
        throw new Error(
          `Only ${submittedAudioFrames} of ${frameCount} audio frames were submitted; the export was stopped.`
        );
      }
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

    currentPhase = 'finalizing';
    await output.finalize();
    if (encodedVideoPackets !== totalFrames) {
      throw new Error(
        `MP4 contains ${encodedVideoPackets} encoded video frames; expected ${totalFrames}.`
      );
    }
    if (audioSource && encodedAudioPackets === 0) {
      throw new Error('MP4 contains no encoded audio packets; the export was stopped.');
    }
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
    let cleanupError: unknown = null;
    if (output) {
      try {
        await output.cancel();
      } catch (error) {
        cleanupError = error;
      }
    }
    if (cancelRequested) {
      post({ type: 'cancelled', phase: 'cancelled' });
      return;
    }
    const details =
      err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    const message = `Export failed during ${currentPhase}${
      currentPhase === 'rendering' ? ` at frame ${currentFrame}/${totalFrames}` : ''
    }: ${details}`;
    const cleanupDetails =
      cleanupError instanceof Error ? `${cleanupError.name}: ${cleanupError.message}` : cleanupError;
    throw new ExportAttemptError(
      cleanupError ? `${message} Partial output cleanup failed: ${String(cleanupDetails)}` : message,
      err instanceof FrameEncodingError &&
        err.isUnexpectedFrameFormat &&
        cleanupError === null
    );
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
  }
}

function postExportError(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  post({
    type: 'error',
    phase: 'error',
    error: message,
  });
}

async function runWorkerExport(req: ExportWorkerRequest): Promise<void> {
  progressOffset = 0;
  progressScale = 1;
  lastProgressPercent = 0;
  usedSoftwareVideoFallback = false;

  try {
    try {
      await runWorkerExportAttempt(req);
    } catch (firstError) {
      if (cancelRequested) {
        post({ type: 'cancelled', phase: 'cancelled' });
        return;
      }

      if (
        !(firstError instanceof ExportAttemptError) ||
        !firstError.canRetryWithSoftware
      ) {
        postExportError(firstError);
        return;
      }

      const { width, height, fps, preset } = req;
      const softwareSupported = await canEncodeVideo('avc', {
        width,
        height,
        bitrate: PRESET_BITRATE[preset].video,
        frameRate: fps,
        hardwareAcceleration: 'prefer-software',
      }).catch(() => false);

      if (cancelRequested) {
        post({ type: 'cancelled', phase: 'cancelled' });
        return;
      }
      if (!softwareSupported) {
        postExportError(
          new Error(
            `${firstError.message} This browser does not report software H.264 support, so a safe retry is unavailable.`
          )
        );
        return;
      }

      const retryFromPercent = lastProgressPercent;
      progressOffset = retryFromPercent;
      progressScale = (100 - retryFromPercent) / 100;
      usedSoftwareVideoFallback = true;
      post({
        type: 'progress',
        phase: 'retrying',
        currentFrame: 0,
        totalFrames: Math.max(
          1,
          Math.ceil((Math.max(0.1, req.compiled.durationSeconds) / req.speed) * fps)
        ),
        percent: retryFromPercent,
        etaSec: null,
        usedSoftwareVideoFallback: true,
      });

      try {
        await runWorkerExportAttempt(req, 'prefer-software');
      } catch (retryError) {
        if (cancelRequested) {
          post({ type: 'cancelled', phase: 'cancelled' });
          return;
        }
        postExportError(
          new Error(
            `Software H.264 retry failed. Initial attempt: ${firstError.message} Software retry: ${retryError instanceof Error ? retryError.message : String(retryError)}`
          )
        );
      }
    }
  } finally {
    closeBitmaps(req.imageAssets);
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
