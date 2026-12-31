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
import { useToastStore } from '../../store/toastStore.ts';
import { Button } from '../ui/Button.tsx';
import { Dialog } from '../ui/Dialog.tsx';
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

function phaseLabel(phase: ExportProgress['phase']): string {
  switch (phase) {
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
  const showToast = useToastStore((s) => s.show);
  const updateToast = useToastStore((s) => s.update);
  const dismissToast = useToastStore((s) => s.dismiss);

  const containerRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const progressToastIdRef = useRef<string | null>(null);
  const lastToastMessageRef = useRef('');
  const exportHistoryRef = useRef<ExportHistoryItem[]>([]);

  const [fps, setFps] = useState<30 | 60>(project?.settings.fps ?? 30);
  const [preset, setPreset] = useState<ExportQualityPreset>('standard');
  const [includeAudio, setIncludeAudio] = useState(true);
  const [support, setSupport] = useState<ExportSupportInfo | null>(null);
  const [checkingSupport, setCheckingSupport] = useState(false);

  const [stage, setStage] = useState<ExportStage>('configure');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [progress, setProgress] = useState<ExportProgress>({
    phase: 'preparing',
    percent: 0,
    currentFrame: 0,
    totalFrames: 0,
    etaSec: null,
    usedAacFallback: false,
  });
  const [result, setResult] = useState<ExportResult | null>(null);
  const [exportHistory, setExportHistory] = useState<ExportHistoryItem[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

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
  const estimatedBytes = estimateExportBytes(durationSec, preset);
  const totalFrames = Math.max(0, Math.ceil(durationSec * fps));

  // Sync default fps when project changes or menu opens while idle
  useEffect(() => {
    if (!open || stage === 'exporting') return;
    setPlaying(false);
    setFps(project?.settings.fps ?? 30);
  }, [open, project?.id]);

  // Run WebCodecs preflight when menu opens
  useEffect(() => {
    if (!open) return;
    let active = true;
    setCheckingSupport(true);
    void checkExportSupport(preset)
      .then((info) => {
        if (active) setSupport(info);
      })
      .finally(() => {
        if (active) setCheckingSupport(false);
      });
    return () => {
      active = false;
    };
  }, [open, preset]);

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
      if (progressToastIdRef.current) {
        useToastStore.getState().dismiss(progressToastIdRef.current);
        progressToastIdRef.current = null;
      }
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

  const clearProgressToast = () => {
    if (progressToastIdRef.current) {
      dismissToast(progressToastIdRef.current);
      progressToastIdRef.current = null;
    }
    lastToastMessageRef.current = '';
  };

  const closeDialog = () => setDialogOpen(false);

  const handleStart = async () => {
    if (!user || !canStart) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setPlaying(false);
    setStage('exporting');
    setDialogOpen(true);
    setErrorMsg(null);
    setResult(null);
    setProgress({
      phase: 'preparing',
      percent: 0,
      currentFrame: 0,
      totalFrames,
      etaSec: null,
      usedAacFallback: false,
    });
    progressToastIdRef.current = showToast('Preparing encoder - 0%', {
      durationMs: 0,
      progress: 0,
      dismissible: false,
    });
    lastToastMessageRef.current = 'Preparing encoder - 0%';
    onOpenChange(false);

    try {
      const exported = await runExport(
        project,
        mediaItems,
        user.mode,
        { fps, preset, includeAudio },
        (next) => {
          setProgress(next);
          const message = `${phaseLabel(next.phase)} - ${Math.round(next.percent)}%`;
          if (progressToastIdRef.current && message !== lastToastMessageRef.current) {
            lastToastMessageRef.current = message;
            updateToast(progressToastIdRef.current, {
              message,
              progress: next.percent,
            });
          }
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
      setDialogOpen(true);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setStage('configure');
        setDialogOpen(false);
        showToast('Export cancelled.');
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : 'Export failed.');
      setStage('error');
      setDialogOpen(true);
    } finally {
      abortRef.current = null;
      clearProgressToast();
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        title="Export MP4 (Ctrl+E)"
        onClick={() => onOpenChange(!open)}
        className={`flex h-11 items-center gap-1.5 rounded-[6px] px-2.5 text-[12px] font-medium transition-colors duration-[120ms] sm:h-[28px] ${
          stage === 'exporting'
            ? 'bg-[#252529] text-[#F2F2F3] ring-1 ring-[#3A3A41]'
            : 'bg-white text-[#0B0B0C] shadow-[0_1px_2px_rgba(0,0,0,0.18)] hover:bg-[#E5E5E7]'
        }`}
      >
        <Export size={13} />
        <span className="tabular-nums">
          {stage === 'exporting' ? `${Math.round(progress.percent)}%` : 'Export'}
        </span>
        <CaretDown
          size={11}
          className={`transition-transform duration-150 ${open ? 'rotate-180' : ''} ${
            stage === 'exporting' ? 'text-[#8E8E93]' : 'text-[#0B0B0C]/70'
          }`}
        />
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
                      {dims.width}×{dims.height} · {formatTimecode(durationSec)}
                    </span>
                    <span className="tabular-nums">~{formatBytes(estimatedBytes)}</span>
                  </div>

                  {support && (!support.webCodecs || !support.offscreenCanvas || !support.h264) && (
                    <div className="flex items-start gap-2 rounded-[6px] bg-[rgba(200,75,75,0.12)] px-2.5 py-2 text-[11px] leading-snug text-[#E88A8A]">
                      <WarningCircle size={13} className="mt-0.5 shrink-0" />
                      <span>Use Chrome, Edge, or Safari with WebCodecs H.264 support.</span>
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
                    <span className="font-medium text-[#F2F2F3]">{phaseLabel(progress.phase)}</span>
                    <span className="tabular-nums text-[#8E8E93]">
                      {Math.round(progress.percent)}%
                    </span>
                  </div>

                  <div className="h-[6px] w-full overflow-hidden rounded-[3px] bg-[#1C1C1F]">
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

                  <Button variant="secondary" fullWidth onClick={() => abortRef.current?.abort()}>
                    Cancel
                  </Button>
                </div>
              )}

              {stage === 'done' && result && (
                <div className="grid grid-cols-2 gap-1.5">
                  <Button variant="secondary" onClick={() => triggerDownload(result.blob, result.fileName)}>
                    <DownloadSimple size={13} />
                    Download
                  </Button>
                  <Button variant="primary" onClick={() => setStage('configure')}>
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
                <section className="mt-4 border-t border-[#29292E] pt-3.5">
                  <div className="mb-1 flex items-center justify-between">
                    <h3 className="text-[11px] font-semibold text-[#D8D8DC]">Recent exports</h3>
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

      <Dialog
        open={dialogOpen}
        title={
          stage === 'exporting'
            ? 'Exporting video'
            : stage === 'done'
              ? 'Your video is ready'
              : 'Export failed'
        }
        onClose={closeDialog}
        widthClass="max-w-[360px]"
        closeOnEscape={false}
        closeOnBackdrop={false}
      >
                    {stage === 'exporting' && (
                      <div className="flex flex-col gap-3">
                        <div className="flex items-end justify-between gap-4">
                          <div>
                            <p className="text-[11px] font-medium text-[#E8E8EB]">
                              {phaseLabel(progress.phase)}
                            </p>
                          </div>
                          <span className="text-[20px] font-semibold tabular-nums tracking-[-0.04em] text-white">
                            {Math.round(progress.percent)}%
                          </span>
                        </div>
                        <div className="h-[5px] overflow-hidden rounded-full bg-[#29292E]">
                          <motion.div
                            className="h-full rounded-full bg-white"
                            initial={{ width: 0 }}
                            animate={{
                              width: `${Math.max(2, Math.min(100, progress.percent))}%`,
                            }}
                            transition={{ duration: 0.2, ease: UI_EASE }}
                          />
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] tabular-nums text-[#85858D]">
                            {formatEta(progress.etaSec)}
                          </span>
                          <Button
                            variant="destructive"
                            onClick={() => abortRef.current?.abort()}
                          >
                            Cancel export
                          </Button>
                        </div>
                      </div>
                    )}

                    {stage === 'done' && result && (
                      <div className="flex flex-col gap-3">
                        <div className="border-b border-[#29292E] pb-3">
                          <CheckCircle
                            size={20}
                            weight="fill"
                            className="mb-2 text-[#6BC17B]"
                          />
                          <p className="break-all text-[11px] font-medium leading-snug text-[#F2F2F3]">
                            {result.fileName}
                          </p>
                          <p className="mt-1 text-[10px] tabular-nums text-[#8E8E93]">
                            {formatBytes(result.sizeBytes)} · {formatTimecode(result.durationSec)}
                            {result.usedAacFallback ? ' · AAC' : ''}
                          </p>
                        </div>
                        <Button
                          variant="primary"
                          fullWidth
                          className="h-[32px] rounded-[6px] text-[11px]"
                          onClick={() => triggerDownload(result.blob, result.fileName)}
                        >
                          <DownloadSimple size={15} />
                          Download MP4
                        </Button>
                      </div>
                    )}

                    {stage === 'error' && (
                      <div className="flex flex-col gap-3">
                        <div className="flex items-start gap-2 text-[11px] leading-snug text-[#E7B8B8]">
                          <WarningCircle size={15} className="mt-0.5 shrink-0" />
                          <span>{errorMsg ?? 'MP4 export failed.'}</span>
                        </div>
                        <Button
                          variant="primary"
                          fullWidth
                          className="h-[32px] rounded-[6px]"
                          onClick={() => void handleStart()}
                        >
                          Retry export
                        </Button>
                      </div>
                    )}
      </Dialog>
    </div>
  );
}
