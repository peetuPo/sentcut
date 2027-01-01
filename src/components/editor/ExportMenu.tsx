import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  CaretDown,
  CheckCircle,
  DownloadSimple,
  Export,
  WarningCircle,
} from '@phosphor-icons/react';
import { UI_EASE } from '../../config/app.ts';
import { compileTimeline, getEffectiveDurationSec } from '../../engine/compiler.ts';
import {
  checkExportSupport,
  estimateExportBytes,
  getExportDimensions,
  runExport,
  triggerDownload,
  type ExportProgress,
  type ExportQualityPreset,
  type ExportResult,
  type ExportSupportInfo,
} from '../../engine/exportController.ts';
import { formatTimecode } from '../../lib/format.ts';
import { formatBytes } from '../../lib/mediaStore.ts';
import { getCompileOptionsForProject } from '../../lib/voiceUtils.ts';
import { useAuthStore } from '../../store/authStore.ts';
import { useEditorStore } from '../../store/editorStore.ts';
import { useMediaStore } from '../../store/mediaStore.ts';
import { Button } from '../ui/Button.tsx';
import { IconButton } from '../ui/IconButton.tsx';
import { Select } from '../ui/Select.tsx';

interface ExportMenuProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

type ExportStage = 'configure' | 'exporting' | 'done' | 'error';

interface ExportHistoryItem extends ExportResult {
  id: string;
}

const MAX_EXPORT_HISTORY = 5;

const PRESET_OPTIONS: ReadonlyArray<{
  value: ExportQualityPreset;
  label: string;
  description: string;
}> = [
  { value: 'high', label: 'High', description: '1080×1920 · 12 Mbps' },
  { value: 'standard', label: 'Standard', description: '1080×1920 · 6.5 Mbps' },
  { value: 'draft', label: 'Draft', description: '720×1280 · 3 Mbps' },
];

function formatEta(etaSec: number | null): string {
  if (etaSec === null || !Number.isFinite(etaSec)) return '—';
  const rounded = Math.max(0, Math.round(etaSec));
  if (rounded < 60) return `${rounded}s left`;
  const m = Math.floor(rounded / 60);
  const s = rounded % 60;
  return `${m}m ${s}s left`;
}

function phaseLabel(progress: ExportProgress): string {
  if (progress.phase === 'retrying') return 'Retrying with software H.264';
  if (progress.usedSoftwareVideoFallback && progress.phase === 'rendering') {
    return 'Rendering with software H.264';
  }
  switch (progress.phase) {
    case 'preparing':
      return 'Preparing encoder';
    case 'mixing-audio':
      return 'Mixing audio';
    case 'rendering':
      return 'Rendering frames';
    case 'encoding-audio':
      return 'Encoding audio';
    case 'finalizing':
      return 'Finalizing MP4';
    case 'done':
      return 'Export complete';
    case 'cancelled':
      return 'Cancelled';
    case 'error':
      return 'Export failed';
  }
}

function ExportSpeedSlider({
  value,
  onChange,
}: {
  value: number;
  onChange: (value: number) => void;
}) {
  const sliderRef = useRef<HTMLDivElement>(null);
  const progress = ((value - 1) / 2) * 100;

  const updateFromPointer = (clientX: number) => {
    const bounds = sliderRef.current?.getBoundingClientRect();
    if (!bounds || bounds.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - bounds.left) / bounds.width));
    onChange(Number((1 + ratio * 2).toFixed(2)));
  };

  return (
    <div className="flex flex-col gap-1">
      <div
        ref={sliderRef}
        role="slider"
        tabIndex={0}
        aria-label="Export speed"
        aria-valuemin={1}
        aria-valuemax={3}
        aria-valuestep={0.01}
        aria-valuenow={value}
        aria-valuetext={`${value.toFixed(2)} times speed`}
        onPointerDown={(event) => {
          event.preventDefault();
          event.currentTarget.focus();
          event.currentTarget.setPointerCapture(event.pointerId);
          updateFromPointer(event.clientX);
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            updateFromPointer(event.clientX);
          }
        }}
        onKeyDown={(event) => {
          let next = value;
          if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next += 0.01;
          else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') next -= 0.01;
          else if (event.key === 'Home') next = 1;
          else if (event.key === 'End') next = 3;
          else return;
          event.preventDefault();
          onChange(Number(Math.max(1, Math.min(3, next)).toFixed(2)));
        }}
        className="relative mx-3 flex h-6 cursor-pointer touch-none items-center outline-none focus-visible:ring-2 focus-visible:ring-white/60"
      >
        <span className="pointer-events-none absolute inset-x-0 h-[4px] rounded-full bg-[#343439]">
          <span
            className="absolute inset-y-0 left-0 rounded-full bg-white"
            style={{ width: `${progress}%` }}
          />
        </span>
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_1px_4px_rgba(0,0,0,0.55)] ring-1 ring-white/70"
          style={{ left: `${progress}%` }}
        />
      </div>
      <div className="flex justify-between px-3 text-[9px] tabular-nums text-[#66666D]">
        <span>1×</span>
        <span>1.5×</span>
        <span>2×</span>
        <span>2.5×</span>
        <span>3×</span>
      </div>
    </div>
  );
}

function disposeExportFile(item: ExportResult): void {
  if (!item.dispose) return;
  void item.dispose().catch((error) => {
    console.error('Failed to remove a temporary export file.', error);
  });
}

export function ExportMenu({ open, onOpenChange }: ExportMenuProps) {
  const user = useAuthStore((s) => s.user);
  const project = useEditorStore((s) => s.project);
  const setPlaying = useEditorStore((s) => s.setPlaying);
  const updateSettings = useEditorStore((s) => s.updateSettings);
  const mediaItems = useMediaStore((s) => s.items);

  const containerRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const exportHistoryRef = useRef<ExportHistoryItem[]>([]);

  const [fps, setFps] = useState<30 | 60>(project?.settings.fps ?? 30);
  const [exportSpeed, setExportSpeed] = useState(1);
  const [preset, setPreset] = useState<ExportQualityPreset>('standard');
  const [includeAudio, setIncludeAudio] = useState(true);
  const [supportResult, setSupportResult] = useState<{
    preset: ExportQualityPreset;
    fps: 30 | 60;
    info: ExportSupportInfo;
  } | null>(null);
  const [checkingSupport, setCheckingSupport] = useState(false);
  const [supportError, setSupportError] = useState<string | null>(null);

  const [stage, setStage] = useState<ExportStage>('configure');
  const [cancelRequested, setCancelRequested] = useState(false);
  const [progress, setProgress] = useState<ExportProgress>({
    phase: 'preparing',
    percent: 0,
    currentFrame: 0,
    totalFrames: 0,
    etaSec: null,
    usedAacFallback: false,
    usedSoftwareVideoFallback: false,
  });
  const [result, setResult] = useState<ExportResult | null>(null);
  const [exportHistory, setExportHistory] = useState<ExportHistoryItem[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const support =
    supportResult?.preset === preset && supportResult.fps === fps ? supportResult.info : null;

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

  const customEndSec = project?.settings.videoEndSeconds ?? null;
  const durationSec = getEffectiveDurationSec(compiled?.durationSeconds ?? 0, customEndSec);
  const dims = getExportDimensions(preset);
  const exportSourceDurationSec = durationSec > 0 ? Math.max(0.1, durationSec) : 0;
  const totalFrames = exportSourceDurationSec
    ? Math.max(1, Math.ceil((exportSourceDurationSec / exportSpeed) * fps))
    : 0;
  const outputDurationSec = totalFrames / fps;
  const estimatedBytes = estimateExportBytes(outputDurationSec, preset);

  // Sync default fps when project changes or menu opens while idle
  useEffect(() => {
    if (!open || stage === 'exporting') return;
    setPlaying(false);
    setFps(project?.settings.fps ?? 30);
  }, [open, project?.id]);

  useEffect(() => {
    setExportSpeed(1);
  }, [project?.id]);

  // Check support against the selected output dimensions, bitrate and frame rate.
  useEffect(() => {
    if (!open) return;
    let active = true;
    setCheckingSupport(true);
    setSupportResult(null);
    setSupportError(null);
    void checkExportSupport(preset, fps)
      .then((info) => {
        if (active) {
          setSupportResult({ preset, fps, info });
          setSupportError(null);
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setSupportResult(null);
          setSupportError(
            error instanceof Error ? error.message : 'Could not check MP4 encoder support.'
          );
        }
      })
      .finally(() => {
        if (active) setCheckingSupport(false);
      });
    return () => {
      active = false;
    };
  }, [open, preset, fps]);

  // Dismiss dropdown when clicking outside or pressing Escape (ignore clicks inside portaled Select listboxes)
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (containerRef.current?.contains(target)) return;
      if (target.closest('[role="listbox"]')) return;
      onOpenChange(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onOpenChange(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onOpenChange]);

  // Cancel cleanly on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
      for (const item of exportHistoryRef.current) {
        disposeExportFile(item);
      }
    };
  }, []);

  if (!project) return null;

  const canStart =
    durationSec > 0 &&
    stage !== 'exporting' &&
    !checkingSupport &&
    Boolean(support?.webCodecs && support?.offscreenCanvas && support?.h264);
  const showButtonProgress = stage === 'exporting' && !open;

  const handleStart = async () => {
    if (!user || !canStart) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setPlaying(false);
    setStage('exporting');
    setCancelRequested(false);
    setErrorMsg(null);
    setResult(null);
    setProgress({
      phase: 'preparing',
      percent: 0,
      currentFrame: 0,
      totalFrames,
      etaSec: null,
      usedAacFallback: false,
      usedSoftwareVideoFallback: false,
    });
    onOpenChange(true);

    try {
      const exported = await runExport(
        project,
        mediaItems,
        user.mode,
        { fps, speed: exportSpeed, preset, includeAudio },
        (next) => {
          setProgress(next);
        },
        controller.signal
      );
      setResult(exported);
      setStage('done');
      const nextHistory = [
        {
          ...exported,
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        },
        ...exportHistoryRef.current,
      ];
      for (const item of nextHistory.slice(MAX_EXPORT_HISTORY)) {
        disposeExportFile(item);
      }
      exportHistoryRef.current = nextHistory.slice(0, MAX_EXPORT_HISTORY);
      setExportHistory(exportHistoryRef.current);
      onOpenChange(true);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setStage('configure');
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : 'Export failed.');
      setStage('error');
      onOpenChange(true);
    } finally {
      abortRef.current = null;
      setCancelRequested(false);
      window.dispatchEvent(new Event('sentcut:export-settled'));
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-busy={stage === 'exporting'}
        aria-label={
          stage === 'exporting'
            ? open
              ? 'Exporting MP4'
              : `Exporting MP4: ${Math.round(progress.percent)} percent`
            : stage === 'done'
              ? 'Export ready'
              : 'Export MP4'
        }
        title="Export MP4 (Ctrl+E)"
        onClick={() => onOpenChange(!open)}
        className={`relative flex h-11 items-center gap-1.5 overflow-hidden rounded-[6px] px-2.5 text-[12px] font-medium transition-colors duration-[120ms] sm:h-[28px] ${
          stage === 'exporting'
            ? 'bg-[#252529] text-[#F2F2F3] ring-1 ring-[#3A3A41]'
            : 'bg-white text-[#0B0B0C] shadow-[0_1px_2px_rgba(0,0,0,0.18)] hover:bg-[#E5E5E7]'
        }`}
      >
        <Export size={13} />
        <span className="tabular-nums">
          {stage === 'exporting'
            ? open
              ? 'Exporting…'
              : `${Math.round(progress.percent)}%`
            : stage === 'done'
              ? 'Ready'
              : 'Export'}
        </span>
        <CaretDown
          size={11}
          className={`transition-transform duration-150 ${open ? 'rotate-180' : ''} ${
            stage === 'exporting' ? 'text-[#8E8E93]' : 'text-[#0B0B0C]/70'
          }`}
        />
        {showButtonProgress && (
          <span
            aria-hidden="true"
            className="absolute inset-x-0 bottom-0 h-[2px] bg-[#1C1C1F]"
          >
            <motion.span
              className="block h-full bg-white"
              animate={{ width: `${Math.max(2, Math.min(100, progress.percent))}%` }}
              transition={{ duration: 0.2, ease: UI_EASE }}
            />
          </span>
        )}
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            role="dialog"
            aria-label="Export MP4"
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={{ duration: 0.16, ease: UI_EASE }}
            style={{ transformOrigin: 'top right' }}
            className="absolute right-0 top-[calc(100%+9px)] z-[85] w-[320px] max-w-[calc(100vw-20px)] overflow-hidden rounded-[10px] bg-[#141416] shadow-[0_18px_48px_rgba(0,0,0,0.62)] ring-1 ring-[#2A2A2F]"
          >
            <div className="max-h-[min(78vh,620px)] overflow-y-auto p-3.5">
              {stage === 'configure' && (
                <div className="flex flex-col gap-3.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-semibold text-[#F2F2F3]">Export MP4</span>
                    <span className="text-[10px] text-[#8E8E93]">H.264 · 9:16</span>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <span className="text-[11px] font-medium text-[#8E8E93]">Quality</span>
                    <Select<ExportQualityPreset>
                      value={preset}
                      onChange={setPreset}
                      ariaLabel="Export quality"
                      options={PRESET_OPTIONS}
                      triggerClassName="h-[30px]"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[11px] font-medium text-[#8E8E93]">Frame rate</span>
                    <div className="flex items-center rounded-[6px] bg-[#1C1C1F] p-0.5">
                      {([30, 60] as const).map((rate) => (
                        <button
                          key={rate}
                          type="button"
                          onClick={() => setFps(rate)}
                          className={`h-[24px] rounded-[4px] px-2.5 tabular-nums text-[11px] font-medium transition-colors duration-[120ms] ${
                            fps === rate
                              ? 'bg-[#2E2E33] text-[#F2F2F3]'
                              : 'text-[#8E8E93] hover:text-[#F2F2F3]'
                          }`}
                        >
                          {rate} fps
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <span className="flex items-center justify-between text-[11px] font-medium text-[#8E8E93]">
                      <span>Export speed</span>
                      <span className="tabular-nums text-[#F2F2F3]">
                        {exportSpeed.toFixed(2)}×
                      </span>
                    </span>
                    <ExportSpeedSlider value={exportSpeed} onChange={setExportSpeed} />
                    <span className="text-[10px] leading-snug text-[#8E8E93]">
                      Speeds up video and audio; audio pitch rises with the speed.
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[11px] font-medium text-[#8E8E93]">Range</span>
                    <div className="flex items-center gap-2">
                      <span className="tabular-nums text-[11.5px] text-[#F2F2F3]">
                        00:00 → {formatTimecode(durationSec)}
                      </span>
                      {customEndSec !== null && (
                        <button
                          type="button"
                          onClick={() =>
                            updateSettings('Reset video end time', { videoEndSeconds: null })
                          }
                          className="text-[10.5px] text-[#8E8E93] underline-offset-2 hover:text-[#F2F2F3] hover:underline"
                        >
                          Reset
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[11px] font-medium text-[#8E8E93]">Output length</span>
                    <span className="tabular-nums text-[11.5px] text-[#F2F2F3]">
                      {formatTimecode(outputDurationSec)}
                    </span>
                  </div>

                  <label className="flex cursor-pointer items-center justify-between gap-3">
                    <span className="text-[11px] font-medium text-[#8E8E93]">Include audio</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={includeAudio}
                      onClick={() => setIncludeAudio((v) => !v)}
                      className={`relative h-[18px] w-[32px] shrink-0 rounded-full transition-colors duration-[120ms] ${
                        includeAudio ? 'bg-[#FFFFFF]' : 'bg-[#2C2C31]'
                      }`}
                    >
                      <span
                        className={`absolute top-[2px] h-[14px] w-[14px] rounded-full transition-transform duration-[120ms] ${
                          includeAudio ? 'left-[16px] bg-[#0B0B0C]' : 'left-[2px] bg-[#8E8E93]'
                        }`}
                      />
                    </button>
                  </label>

                  <div className="flex items-center justify-between gap-2 border-y border-[#29292E] py-2 text-[10px] text-[#8E8E93]">
                    <span className="tabular-nums">
                      {dims.width}×{dims.height} · {formatTimecode(outputDurationSec)}
                    </span>
                    <span className="tabular-nums">~{formatBytes(estimatedBytes)}</span>
                  </div>

                  {support && (!support.webCodecs || !support.offscreenCanvas || !support.h264) && (
                    <div className="flex items-start gap-2 rounded-[6px] bg-[rgba(200,75,75,0.12)] px-2.5 py-2 text-[11px] leading-snug text-[#E88A8A]">
                      <WarningCircle size={13} className="mt-0.5 shrink-0" />
                      <span>Use Chrome, Edge, or Safari with WebCodecs H.264 support.</span>
                    </div>
                  )}

                  {supportError && (
                    <div className="rounded-[6px] bg-[rgba(200,75,75,0.12)] px-2.5 py-2 text-[11px] leading-snug text-[#E88A8A]">
                      Could not check export support: {supportError}
                    </div>
                  )}

                  {support && support.h264 && includeAudio && !support.aacNative && (
                    <p className="text-[10.5px] text-[#8E8E93]">Using built-in AAC encoder.</p>
                  )}

                  {durationSec <= 0 && (
                    <p className="text-[11px] text-[#E88A8A]">Add a message before exporting.</p>
                  )}

                  <Button
                    variant="primary"
                    fullWidth
                    disabled={!canStart}
                    onClick={() => void handleStart()}
                  >
                    <DownloadSimple size={14} />
                    Export MP4
                  </Button>
                </div>
              )}

              {stage === 'exporting' && (
                <div className="flex flex-col gap-3">
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="font-medium text-[#F2F2F3]">{phaseLabel(progress)}</span>
                    <span className="tabular-nums text-[#8E8E93]">
                      {Math.round(progress.percent)}%
                    </span>
                  </div>

                  <div
                    role="progressbar"
                    aria-label="Export progress"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(progress.percent)}
                    className="h-[6px] w-full overflow-hidden rounded-[3px] bg-[#1C1C1F]"
                  >
                    <motion.div
                      className="h-full bg-[#FFFFFF]"
                      initial={{ width: 0 }}
                      animate={{ width: `${Math.max(2, Math.min(100, progress.percent))}%` }}
                      transition={{ duration: 0.2, ease: UI_EASE }}
                    />
                  </div>

                  <div className="flex items-center justify-between tabular-nums text-[11px] text-[#8E8E93]">
                    <span>
                      Frame {progress.currentFrame} / {progress.totalFrames || totalFrames}
                    </span>
                    <span>{formatEta(progress.etaSec)}</span>
                  </div>

                  <Button
                    variant="secondary"
                    fullWidth
                    disabled={cancelRequested}
                    onClick={() => {
                      setCancelRequested(true);
                      abortRef.current?.abort();
                    }}
                  >
                    {cancelRequested ? 'Canceling export…' : 'Cancel export'}
                  </Button>
                </div>
              )}

              {stage === 'done' && result && (
                <div className="flex flex-col gap-3">
                  <div className="flex items-start gap-2 border-b border-[#29292E] pb-3">
                    <CheckCircle size={16} weight="fill" className="mt-0.5 shrink-0 text-[#6BC17B]" />
                    <div className="min-w-0">
                      <p className="text-[12px] font-medium text-[#F2F2F3]">Your video is ready</p>
                      <p className="mt-1 break-all text-[11px] text-[#D8D8DC]">{result.fileName}</p>
                      <p className="mt-1 text-[10px] tabular-nums text-[#8E8E93]">
                        {formatBytes(result.sizeBytes)} · {formatTimecode(result.durationSec)}
                        {result.usedAacFallback ? ' · AAC' : ''}
                        {result.usedSoftwareVideoFallback ? ' · Software H.264' : ''}
                      </p>
                    </div>
                  </div>
                  <Button
                    variant="primary"
                    fullWidth
                    onClick={() => triggerDownload(result.blob, result.fileName)}
                  >
                    <DownloadSimple size={13} />
                    Download MP4
                  </Button>
                  <Button variant="secondary" fullWidth onClick={() => setStage('configure')}>
                    Export again
                  </Button>
                </div>
              )}

              {stage === 'error' && (
                <div className="flex flex-col gap-3">
                  <div className="flex items-start gap-2 rounded-[6px] bg-[rgba(200,75,75,0.12)] px-2.5 py-2 text-[11.5px] leading-snug text-[#E88A8A]">
                    <WarningCircle size={14} className="mt-0.5 shrink-0" />
                    <span>{errorMsg ?? 'MP4 export failed.'}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <Button variant="secondary" onClick={() => setStage('configure')}>
                      Back
                    </Button>
                    <Button variant="primary" onClick={() => void handleStart()}>
                      Retry
                    </Button>
                  </div>
                </div>
              )}

              {exportHistory.length > 0 && (
                <section className="mt-4 pt-3.5">
                  <div className="mb-1 flex items-center gap-2">
                    <h3 className="shrink-0 text-[11px] font-semibold text-[#55555A]">
                      Recent exports
                    </h3>
                    <span aria-hidden="true" className="h-px flex-1 bg-[#55555A]" />
                  </div>
                  <div>
                    {exportHistory.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center gap-2 border-b border-[#29292E] py-2 last:border-0"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[11px] font-medium text-[#E7E7EA]">
                            {item.fileName}
                          </p>
                          <p className="mt-0.5 text-[10px] tabular-nums text-[#8E8E93]">
                            {formatBytes(item.sizeBytes)} · {formatTimecode(item.durationSec)}
                          </p>
                        </div>
                        <IconButton
                          label={`Download ${item.fileName}`}
                          onClick={() => triggerDownload(item.blob, item.fileName)}
                          className="h-[24px] w-[24px] text-[#B8B8BE] hover:text-white"
                        >
                          <DownloadSimple size={13} />
                        </IconButton>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

    </div>
  );
}
