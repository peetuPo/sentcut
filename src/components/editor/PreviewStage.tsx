import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CornersOut,
  FrameCorners,
  Pause,
  Play,
  SkipBack,
  SkipForward,
} from '@phosphor-icons/react';
import { CANVAS_DIMENSIONS } from '../../config/app.ts';
import { compileTimeline, getEffectiveDurationSec } from '../../engine/compiler.ts';
import { renderFrame } from '../../engine/renderFrame.ts';
import { soundEngine } from '../../lib/audioEngine.ts';
import { formatTimecode } from '../../lib/format.ts';
import { mediaRepository } from '../../lib/mediaStore.ts';
import { getCompileOptionsForProject } from '../../lib/voiceUtils.ts';
import { useAuthStore } from '../../store/authStore.ts';
import { useEditorStore, type PreviewZoom } from '../../store/editorStore.ts';
import { useMediaStore } from '../../store/mediaStore.ts';
import type { SafeAreaGuideMode } from '../../types/project.ts';
import { IconButton } from '../ui/IconButton.tsx';

const ZOOM_OPTIONS: { value: PreviewZoom; label: string }[] = [
  { value: 'fit', label: 'Fit' },
  { value: 0.5, label: '50%' },
  { value: 0.75, label: '75%' },
  { value: 1, label: '100%' },
];

function SafeAreaOverlay({ mode }: { mode: SafeAreaGuideMode }) {
  if (mode === 'none') return null;

  const topSafe = mode === 'shorts' ? '10%' : '12%';
  const bottomSafe = mode === 'tiktok' ? '22%' : mode === 'reels' ? '20%' : '18%';
  const rightSafe = mode === 'tiktok' ? '16%' : '14%';

  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 select-none">
      <div
        className="absolute inset-x-0 top-0 border-b border-dashed border-white/40 bg-black/25"
        style={{ height: topSafe }}
      />
      <div
        className="absolute inset-x-0 bottom-0 border-t border-dashed border-white/40 bg-black/25"
        style={{ height: bottomSafe }}
      >
        <span className="absolute left-3 top-2 text-[10px] font-medium text-white/75">
          {mode === 'tiktok' ? 'TikTok UI' : mode === 'reels' ? 'Reels UI' : 'Shorts UI'}
        </span>
      </div>
      <div
        className="absolute right-0 border-l border-dashed border-white/40 bg-black/20"
        style={{ top: topSafe, bottom: bottomSafe, width: rightSafe }}
      />
    </div>
  );
}

export function PreviewStage() {
  const user = useAuthStore((s) => s.user);
  const mediaItems = useMediaStore((s) => s.items);
  const loadMedia = useMediaStore((s) => s.load);
  const loadedForUser = useMediaStore((s) => s.loadedForUser);

  const project = useEditorStore((s) => s.project);
  const previewZoom = useEditorStore((s) => s.previewZoom);
  const playheadSeconds = useEditorStore((s) => s.playheadSeconds);
  const isPlaying = useEditorStore((s) => s.isPlaying);
  const playbackRate = useEditorStore((s) => s.playbackRate);
  const setPreviewZoom = useEditorStore((s) => s.setPreviewZoom);
  const setPlayhead = useEditorStore((s) => s.setPlayhead);
  const setPlaying = useEditorStore((s) => s.setPlaying);
  const togglePlay = useEditorStore((s) => s.togglePlay);
  const stepFrames = useEditorStore((s) => s.stepFrames);
  const updateSettings = useEditorStore((s) => s.updateSettings);

  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const bgVideoRef = useRef<HTMLVideoElement | null>(null);
  const [videoReadyTick, setVideoReadyTick] = useState(0);
  const [backgroundVideoReloadKey, setBackgroundVideoReloadKey] = useState(0);
  const [backgroundVideoError, setBackgroundVideoError] = useState<string | null>(null);
  const [imageAssets, setImageAssets] = useState<Record<string, HTMLImageElement>>({});
  const [stageSize, setStageSize] = useState({ width: 480, height: 640 });
  const [fontsReady, setFontsReady] = useState(false);

  const compiled = useMemo(
    () =>
      project
        ? compileTimeline(
            project.script,
            getCompileOptionsForProject(project.settings, project.timeline)
          )
        : null,
    [
      project?.script,
      project?.timeline.voiceClips,
      project?.timeline.tracks,
      project?.settings.voiceGapSec,
      project?.settings.sendSfxVolume,
      project?.settings.receiveSfxVolume,
    ]
  );

  const durationSeconds = getEffectiveDurationSec(
    compiled?.durationSeconds ?? 0,
    project?.settings.videoEndSeconds
  );

  // Ensure media library is loaded so background videos & image bubbles resolve on refresh
  useEffect(() => {
    if (!user) return;
    if (loadedForUser !== user.id) {
      void loadMedia(user.mode, user.id);
    }
  }, [user, loadedForUser, loadMedia]);

  const activeBgId = project?.settings.backgroundMediaId ?? null;
  const activeBgMedia = useMemo(
    () => (activeBgId ? mediaItems.find((m) => m.id === activeBgId) ?? null : null),
    [activeBgId, mediaItems]
  );

  // Load active background video into a hidden <video> element
  useEffect(() => {
    let cancelled = false;
    let refreshAttempted = false;

    const disposeCurrent = () => {
      if (bgVideoRef.current) {
        const old = bgVideoRef.current;
        old.onloadeddata = null;
        old.onseeked = null;
        old.onerror = null;
        old.pause();
        old.removeAttribute('src');
        old.load();
        bgVideoRef.current = null;
      }
    };

    if (!user || !activeBgId || !activeBgMedia) {
      disposeCurrent();
      setBackgroundVideoError(null);
      setVideoReadyTick((t) => t + 1);
      return;
    }

    disposeCurrent();
    setBackgroundVideoError(null);

    const isRemote = (activeBgMedia.storageMode ?? user.mode) === 'supabase';
    const reportLoadError = (message: string) => {
      if (cancelled) return;
      if (isRemote && !refreshAttempted) {
        refreshAttempted = true;
        disposeCurrent();
        void loadVideo(true);
        return;
      }
      disposeCurrent();
      setBackgroundVideoError(message);
      setVideoReadyTick((t) => t + 1);
    };

    const loadVideo = async (forceRefresh = false) => {
      try {
        const url = await mediaRepository.resolvePlaybackUrl(user.mode, activeBgMedia, {
          forceRefresh,
        });
        if (cancelled) return;
        if (!url) {
          reportLoadError(`Could not resolve ${activeBgMedia.name}.`);
          return;
        }

        const video = document.createElement('video');
        video.crossOrigin = 'anonymous';
        video.playsInline = true;
        video.preload = 'auto';
        video.muted = true;
        video.loop = true;
        video.onloadeddata = () => {
          if (!cancelled) {
            setBackgroundVideoError(null);
            setVideoReadyTick((t) => t + 1);
          }
        };
        video.onseeked = () => {
          if (!cancelled) setVideoReadyTick((t) => t + 1);
        };
        video.onerror = () => {
          const detail = video.error?.message || 'The browser could not decode the video.';
          reportLoadError(`${activeBgMedia.name}: ${detail}`);
        };
        bgVideoRef.current = video;
        video.src = url;
      } catch (error) {
        reportLoadError(
          error instanceof Error ? error.message : `Could not load ${activeBgMedia.name}.`
        );
      }
    };

    void loadVideo();

    return () => {
      cancelled = true;
      disposeCurrent();
    };
  }, [
    user?.id,
    user?.mode,
    activeBgId,
    activeBgMedia?.id,
    activeBgMedia?.storage_path,
    backgroundVideoReloadKey,
  ]);

  useEffect(() => {
    const handleExportSettled = () => {
      if (activeBgMedia?.kind === 'background') {
        setBackgroundVideoReloadKey((key) => key + 1);
      } else {
        setVideoReadyTick((tick) => tick + 1);
      }
    };
    window.addEventListener('sentcut:export-settled', handleExportSettled);
    return () => window.removeEventListener('sentcut:export-settled', handleExportSettled);
  }, [activeBgMedia?.kind]);

  // Resolve script image references ("asset:<name>") from uploaded Images media
  useEffect(() => {
    if (!user || !project) return;
    const imageRefs = new Set<string>();
    for (const item of project.script.timeline) {
      if (item.kind === 'image' && item.image.startsWith('asset:')) {
        imageRefs.add(item.image);
      }
    }
    if (imageRefs.size === 0) {
      setImageAssets((prev) => (Object.keys(prev).length === 0 ? prev : {}));
      return;
    }

    let cancelled = false;
    void Promise.all(
      Array.from(imageRefs).map(async (ref) => {
        const targetName = ref.slice('asset:'.length).toLowerCase();
        const found = mediaItems.find((m) => {
          if (m.kind !== 'image') return false;
          const lower = m.name.toLowerCase();
          return lower === targetName || lower.replace(/\.[^.]+$/, '') === targetName;
        });
        if (!found) return null;
        const url = await mediaRepository.resolvePlaybackUrl(user.mode, found);
        if (!url) return null;
        return new Promise<[string, HTMLImageElement] | null>((resolve) => {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => resolve([ref, img]);
          img.onerror = () => resolve(null);
          img.src = url;
        });
      })
    ).then((entries) => {
      if (cancelled) return;
      const next: Record<string, HTMLImageElement> = {};
      for (const entry of entries) {
        if (entry) next[entry[0]] = entry[1];
      }
      setImageAssets(next);
    });

    return () => {
      cancelled = true;
    };
  }, [user?.id, user?.mode, project?.script, mediaItems]);

  // Keep sound engine volumes synced to project settings
  useEffect(() => {
    if (!project) return;
    soundEngine.setSendVolume(project.settings.sendSfxVolume);
    soundEngine.setReceiveVolume(project.settings.receiveSfxVolume);
  }, [project?.settings.sendSfxVolume, project?.settings.receiveSfxVolume]);

  // Preload audio clip buffers so playback triggers immediately
  useEffect(() => {
    if (!user || !project) return;
    const audioClips = project.timeline.clips.filter(
      (c) => c.mediaId && c.trackId !== 'background'
    );
    for (const clip of audioClips) {
      if (!clip.mediaId || soundEngine.getCachedPeaks(clip.mediaId)) continue;
      const item = mediaItems.find((m) => m.id === clip.mediaId);
      if (!item) continue;
      void mediaRepository.resolvePlaybackUrl(user.mode, item).then((url) => {
        if (url && clip.mediaId) {
          void soundEngine.loadMediaAudio(clip.mediaId, url, 320);
        }
      });
    }
  }, [user?.id, user?.mode, project?.timeline.clips, mediaItems]);

  // Sync timeline audio clips (music / sfx / voice) with playhead, track mute/solo, and music ducking
  useEffect(() => {
    if (!project || !isPlaying) {
      soundEngine.stopAllClips();
      return;
    }
    const anySolo = Object.values(project.timeline.tracks).some((t) => t.solo);
    const audioClips = project.timeline.clips
      .filter(
        (c): c is typeof c & { trackId: 'music' | 'sfx' | 'voice' } =>
          c.trackId !== 'background'
      )
      .map((c) => {
        const track = project.timeline.tracks[c.trackId];
        return {
          id: c.id,
          trackId: c.trackId,
          mediaId: c.mediaId,
          startTime: c.startTime,
          duration: c.duration,
          sourceOffset: c.sourceOffset,
          volume: c.volume,
          fadeIn: c.fadeIn,
          fadeOut: c.fadeOut,
          loop: c.loop,
          muted: c.muted || track.muted || (anySolo && !track.solo),
        };
      });
    soundEngine.syncClips(audioClips, playheadSeconds, isPlaying, {
      enabled: project.settings.musicDuckingEnabled,
      level: project.settings.musicDuckingLevel,
    });
  }, [
    project?.timeline.clips,
    project?.timeline.tracks,
    project?.settings.musicDuckingEnabled,
    project?.settings.musicDuckingLevel,
    playheadSeconds,
    isPlaying,
  ]);

  useEffect(() => {
    return () => {
      soundEngine.stopAllClips();
    };
  }, []);

  useEffect(() => {
    let active = true;
    if (typeof document !== 'undefined' && document.fonts) {
      void document.fonts.ready.then(() => {
        if (active) setFontsReady(true);
      });
    } else {
      setFontsReady(true);
    }
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) {
        setStageSize({ width: rect.width, height: rect.height });
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Sync background video mute/speed/time cleanly during playback or scrubbing
  useEffect(() => {
    const video = bgVideoRef.current;
    if (!video || !project) return;
    const bgTrack = project.timeline.tracks.background;
    const anySolo = Object.values(project.timeline.tracks).some((t) => t.solo);
    const bgMuted =
      project.settings.backgroundMuted ||
      bgTrack.muted ||
      (anySolo && !bgTrack.solo);

    video.muted = bgMuted;
    video.loop = project.settings.backgroundLoop;
    video.playbackRate = Math.max(0.25, Math.min(2, project.settings.backgroundSpeed));

    const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    if (dur > 0) {
      const targetRaw =
        project.settings.backgroundStartOffset + playheadSeconds * project.settings.backgroundSpeed;
      const targetTime = project.settings.backgroundLoop
        ? targetRaw % dur
        : Math.min(dur - 0.01, Math.max(0, targetRaw));

      if (isPlaying && playbackRate > 0) {
        if (Math.abs(video.currentTime - targetTime) > 0.35) {
          video.currentTime = targetTime;
        }
        if (video.paused) {
          void video.play().catch(() => {
            // Autoplay fallback
          });
        }
      } else {
        if (!video.paused) video.pause();
        if (Math.abs(video.currentTime - targetTime) > 0.03) {
          video.currentTime = targetTime;
        }
      }
    }
  }, [
    project?.settings.backgroundMuted,
    project?.settings.backgroundLoop,
    project?.settings.backgroundSpeed,
    project?.settings.backgroundStartOffset,
    project?.timeline.tracks.background,
    playheadSeconds,
    isPlaying,
    playbackRate,
    videoReadyTick,
  ]);

  // Playback loop synced to Web Audio API clock with single-shot SFX triggering
  useEffect(() => {
    if (!isPlaying || !compiled || !project || durationSeconds <= 0) return;

    soundEngine.resume();
    let rafId = 0;
    let lastAudioClock = soundEngine.currentTime;
    let localTime = useEditorStore.getState().playheadSeconds;
    const firedIds = new Set<string>();

    for (const ev of compiled.events) {
      if (ev.appearTime < localTime) firedIds.add(ev.id);
    }

    const tick = () => {
      const nowClock = soundEngine.currentTime;
      const dt = Math.max(0, Math.min(0.1, nowClock - lastAudioClock));
      lastAudioClock = nowClock;

      const rate = useEditorStore.getState().playbackRate;
      const prevTime = localTime;
      localTime = Math.max(0, Math.min(durationSeconds, localTime + dt * rate));

      if (rate > 0) {
        const currentProj = useEditorStore.getState().project;
        const sfxTrack = currentProj?.timeline.tracks.sfx;
        const anySolo = currentProj
          ? Object.values(currentProj.timeline.tracks).some((t) => t.solo)
          : false;
        const sfxMuted = sfxTrack ? sfxTrack.muted || (anySolo && !sfxTrack.solo) : false;

        for (const ev of compiled.events) {
          if (
            ev.kind === 'message' &&
            ev.sfxEnabled &&
            !firedIds.has(ev.id) &&
            prevTime <= ev.appearTime &&
            localTime >= ev.appearTime
          ) {
            firedIds.add(ev.id);
            if (ev.isMe) soundEngine.playSend(sfxMuted);
            else soundEngine.playReceive(sfxMuted);
          }
        }
      }

      setPlayhead(localTime, durationSeconds);

      if (localTime >= durationSeconds && rate > 0) {
        setPlaying(false);
        return;
      }
      if (localTime <= 0 && rate < 0) {
        setPlaying(false);
        return;
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying, compiled, durationSeconds, project?.id, setPlayhead, setPlaying]);

  // Draw deterministic frame via the shared Canvas 2D renderFrame function
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !project || !fontsReady || !compiled) return;

    const internalScale = project.settings.previewHalfRes ? 0.5 : 1;
    const targetW = Math.round(CANVAS_DIMENSIONS.width * internalScale);
    const targetH = Math.round(CANVAS_DIMENSIONS.height * internalScale);

    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const bgTrackHidden = project.timeline.tracks.background.hidden;
    const video = bgVideoRef.current;
    const bgSource =
      !bgTrackHidden && video && video.readyState >= 2 ? video : null;

    renderFrame(project, playheadSeconds, ctx, {
      width: targetW,
      height: targetH,
      compiled,
      backgroundSource: bgSource,
      imageAssets,
    });
  }, [project, playheadSeconds, fontsReady, compiled, videoReadyTick, imageAssets]);

  if (!project || !compiled) return null;
  const { settings } = project;

  const padX = 32;
  const padY = 24;
  const availW = Math.max(120, stageSize.width - padX * 2);
  const availH = Math.max(180, stageSize.height - padY * 2);

  const fitScale = Math.min(availW / CANVAS_DIMENSIONS.width, availH / CANVAS_DIMENSIONS.height);
  const resolvedScale =
    previewZoom === 'fit'
      ? fitScale
      : previewZoom === 0.5
      ? fitScale * 0.65
      : previewZoom === 0.75
      ? fitScale * 0.85
      : Math.min(1, fitScale * 1.25);

  const frameW = Math.round(CANVAS_DIMENSIONS.width * resolvedScale);
  const frameH = Math.round(CANVAS_DIMENSIONS.height * resolvedScale);

  const cycleGuide = () => {
    const order: SafeAreaGuideMode[] = ['none', 'tiktok', 'reels', 'shorts'];
    const idx = order.indexOf(settings.safeAreaGuide);
    const next = order[(idx + 1) % order.length];
    updateSettings(`Set safe-area guide to ${next}`, { safeAreaGuide: next });
  };

  return (
    <section className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[#0B0B0C]">
      <div
        ref={stageRef}
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-auto"
      >
        <div
          className="relative shrink-0 overflow-hidden ring-1 ring-[#232327]"
          style={{ width: `${frameW}px`, height: `${frameH}px` }}
        >
          <canvas
            ref={canvasRef}
            className="block h-full w-full"
            aria-label="9:16 video preview"
          />
          <SafeAreaOverlay mode={settings.safeAreaGuide} />
          {activeBgId &&
            backgroundVideoError &&
            !project.timeline.tracks.background.hidden && (
            <div
              role="alert"
              title={backgroundVideoError}
              className="absolute left-2 right-2 top-2 rounded-md bg-black/80 px-2.5 py-2 text-[10px] leading-snug text-[#F2B8B8]"
            >
              Background video unavailable. Refresh or choose another file.
            </div>
          )}
        </div>
      </div>

      <div className="flex h-[56px] shrink-0 items-center justify-between gap-1 border-t border-[#1C1C1F] bg-[#141416] px-2 sm:h-[36px] sm:gap-2 sm:px-3">
        <div className="flex min-w-0 items-center gap-1 tabular-nums text-[10px] sm:min-w-[116px] sm:gap-1.5 sm:text-[11px]">
          <span className="text-[#F2F2F3]">{formatTimecode(playheadSeconds)}</span>
          <span className="text-[#55555A]">/</span>
          <span className="text-[#8E8E93]">{formatTimecode(durationSeconds)}</span>
        </div>

        <div className="flex items-center gap-0.5">
          <IconButton
            label="Step back 1 frame"
            shortcut="←"
            tooltipSide="top"
            className="hidden sm:inline-flex"
            disabled={durationSeconds <= 0}
            onClick={() => stepFrames(-1, durationSeconds)}
          >
            <SkipBack size={13} />
          </IconButton>
          <IconButton
            label={isPlaying ? 'Pause' : 'Play'}
            shortcut="Space"
            tooltipSide="top"
            className="h-11 w-11 sm:h-7 sm:w-7"
            disabled={durationSeconds <= 0}
            active={isPlaying}
            onClick={() => {
              soundEngine.resume();
              togglePlay(durationSeconds);
            }}
          >
            {isPlaying ? <Pause size={14} weight="fill" /> : <Play size={14} weight="fill" />}
          </IconButton>
          <IconButton
            label="Step forward 1 frame"
            shortcut="→"
            tooltipSide="top"
            className="hidden sm:inline-flex"
            disabled={durationSeconds <= 0}
            onClick={() => stepFrames(1, durationSeconds)}
          >
            <SkipForward size={13} />
          </IconButton>
          {isPlaying && playbackRate !== 1 && (
            <span className="ml-1 tabular-nums text-[10px] text-[#8E8E93]">
              {playbackRate}×
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          <IconButton
            label={`Safe-area guides: ${settings.safeAreaGuide === 'none' ? 'Off' : settings.safeAreaGuide}`}
            tooltipSide="top"
            className="h-11 w-11 sm:h-7 sm:w-7"
            active={settings.safeAreaGuide !== 'none'}
            onClick={cycleGuide}
          >
            <FrameCorners size={14} />
          </IconButton>

          <div className="hidden items-center rounded-[6px] bg-[#1C1C1F] p-0.5 sm:flex">
            {ZOOM_OPTIONS.map((opt) => (
              <button
                key={String(opt.value)}
                type="button"
                onClick={() => setPreviewZoom(opt.value)}
                className={`h-[22px] rounded-[4px] px-2 tabular-nums text-[11px] font-medium transition-colors duration-[120ms] ${
                  previewZoom === opt.value
                    ? 'bg-[#2E2E33] text-[#F2F2F3]'
                    : 'text-[#8E8E93] hover:text-[#F2F2F3]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <IconButton
            label="Fit to viewport"
            tooltipSide="top"
            className="h-11 w-11 sm:h-7 sm:w-7"
            onClick={() => setPreviewZoom('fit')}
          >
            <CornersOut size={14} />
          </IconButton>
        </div>
      </div>
    </section>
  );
}
