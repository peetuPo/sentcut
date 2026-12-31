import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowCounterClockwise,
  Copy,
  Eye,
  EyeSlash,
  LockSimple,
  LockSimpleOpen,
  Magnet,
  Scissors,
  SpeakerHigh,
  SpeakerSlash,
  Trash,
} from '@phosphor-icons/react';
import { compileTimeline, getEffectiveDurationSec } from '../../engine/compiler.ts';
import { TRACK_ORDER } from '../../lib/schemas.ts';
import { getCompileOptionsForProject } from '../../lib/voiceUtils.ts';
import { useEditorStore } from '../../store/editorStore.ts';
import { useMediaStore } from '../../store/mediaStore.ts';
import { useToastStore } from '../../store/toastStore.ts';
import type { ClipTrackId, TimelineClip, TrackId } from '../../types/project.ts';
import { IconButton } from '../ui/IconButton.tsx';
import { Tooltip } from '../ui/Tooltip.tsx';
import { WaveformCanvas } from './WaveformCanvas.tsx';

const SNAP_THRESHOLD_PX = 8;
const VIRTUAL_OVERSCAN_PX = 320;
const RULER_HEIGHT_PX = 24;
const LANE_HEIGHT_PX = 32;
const EDGE_SCROLL_ZONE_PX = 48;
const EDGE_SCROLL_EDGE_PX_PER_FRAME = 10;
const EDGE_SCROLL_MAX_PX_PER_FRAME = 68;
const MOBILE_TRACK_LABELS: Record<TrackId, string> = {
  background: 'BG',
  messages: 'Chat',
  music: 'Music',
  sfx: 'SFX',
  voice: 'Voice',
};

interface DragPreview {
  kind: 'move-clip' | 'trim-clip' | 'move-item' | 'trim-item';
  targetId: string;
  targetIds: string[];
  edge?: 'left' | 'right';
  startClientX: number;
  originTime: number;
  originDuration: number;
  deltaSec: number;
}

interface BoxSelectState {
  startX: number;
  startY: number;
  currX: number;
  currY: number;
  additive: boolean;
  baseItemIds: string[];
  baseClipIds: string[];
}

interface ContextMenuState {
  x: number;
  y: number;
  kind: 'clip' | 'item';
  id: string;
}

function getClipTrackForMediaKind(mediaKind: string): ClipTrackId | null {
  if (mediaKind === 'background') return 'background';
  if (mediaKind === 'music') return 'music';
  if (mediaKind === 'sfx') return 'sfx';
  if (mediaKind === 'voice') return 'voice';
  return null;
}

export function TimelinePanel() {
  const project = useEditorStore((s) => s.project);
  const playheadSeconds = useEditorStore((s) => s.playheadSeconds);
  const isPlaying = useEditorStore((s) => s.isPlaying);
  const selectedItemId = useEditorStore((s) => s.selectedItemId);
  const selectedItemIds = useEditorStore((s) => s.selectedItemIds);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const selectedClipIds = useEditorStore((s) => s.selectedClipIds);

  const updateTrack = useEditorStore((s) => s.updateTrack);
  const setTimelineOption = useEditorStore((s) => s.setTimelineOption);
  const setPlayhead = useEditorStore((s) => s.setPlayhead);
  const setPlaying = useEditorStore((s) => s.setPlaying);
  const selectItem = useEditorStore((s) => s.selectItem);
  const selectClip = useEditorStore((s) => s.selectClip);
  const setSelection = useEditorStore((s) => s.setSelection);
  const clearSelection = useEditorStore((s) => s.clearSelection);
  const updateSettings = useEditorStore((s) => s.updateSettings);
  const addClip = useEditorStore((s) => s.addClip);
  const updateClip = useEditorStore((s) => s.updateClip);
  const moveClips = useEditorStore((s) => s.moveClips);
  const trimClip = useEditorStore((s) => s.trimClip);
  const deleteClips = useEditorStore((s) => s.deleteClips);
  const moveScriptItemTiming = useEditorStore((s) => s.moveScriptItemTiming);
  const trimScriptItem = useEditorStore((s) => s.trimScriptItem);
  const deleteScriptItem = useEditorStore((s) => s.deleteScriptItem);
  const resetItemTiming = useEditorStore((s) => s.resetItemTiming);
  const splitAtPlayhead = useEditorStore((s) => s.splitAtPlayhead);
  const duplicateSelected = useEditorStore((s) => s.duplicateSelected);
  const deleteSelected = useEditorStore((s) => s.deleteSelected);

  const mediaItems = useMediaStore((s) => s.items);
  const showToast = useToastStore((s) => s.show);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const laneAreaRef = useRef<HTMLDivElement>(null);
  const scrubbingRef = useRef(false);
  const lastPointerRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const boxSelectRef = useRef<BoxSelectState | null>(null);
  const boxMovedRef = useRef(false);
  const draggingEndRef = useRef(false);

  const [scrollLeft, setScrollLeft] = useState(0);
  const [viewportWidth, setViewportWidth] = useState(800);
  const [dragPreview, setDragPreview] = useState<DragPreview | null>(null);
  const [boxSelect, setBoxSelect] = useState<BoxSelectState | null>(null);
  const [endPreviewSec, setEndPreviewSec] = useState<number | null>(null);
  const [snapLineSec, setSnapLineSec] = useState<number | null>(null);
  const [dropHoverTrack, setDropHoverTrack] = useState<TrackId | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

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

  // Track horizontal viewport width for virtualization
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const update = () => setViewportWidth(el.clientWidth || 800);
    update();
    const obs = new ResizeObserver(update);
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  // Dismiss context menu on outside click or Escape
  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [contextMenu]);

  // Ctrl/Cmd + wheel zoom anchored to cursor position
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el || !project) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const state = useEditorStore.getState();
      const currZoom = state.project?.timeline.zoomPxPerSec ?? 60;
      const rect = el.getBoundingClientRect();
      const cursorX = e.clientX - rect.left;
      const anchorTime = (el.scrollLeft + cursorX) / currZoom;

      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      const nextZoom = Math.max(20, Math.min(240, Math.round(currZoom * factor)));
      if (nextZoom === currZoom) return;

      setTimelineOption('zoomPxPerSec', nextZoom);
      requestAnimationFrame(() => {
        if (scrollContainerRef.current) {
          scrollContainerRef.current.scrollLeft = Math.max(0, anchorTime * nextZoom - cursorX);
        }
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [project?.id, setTimelineOption]);

  // Auto-scroll timeline during playback so playhead stays comfortably in view
  useEffect(() => {
    if (!isPlaying || !project) return;
    const el = scrollContainerRef.current;
    if (!el) return;
    const zoomPx = project.timeline.zoomPxPerSec;
    const headX = playheadSeconds * zoomPx;
    const viewW = el.clientWidth;
    if (viewW <= 0) return;

    const leftBound = el.scrollLeft + 32;
    const rightBound = el.scrollLeft + viewW - 64;

    if (headX > rightBound) {
      el.scrollLeft = Math.max(0, headX - Math.round(viewW * 0.25));
    } else if (headX < leftBound) {
      el.scrollLeft = Math.max(0, headX - 32);
    }
  }, [isPlaying, playheadSeconds, project?.timeline.zoomPxPerSec]);

  // Progressive edge auto-scroll: gentle inside the 48px band, then accelerates further past the edge
  const getEdgeScrollVelocity = (clientPos: number, minEdge: number, maxEdge: number): number => {
    const computeSpeed = (dist: number): number => {
      if (dist <= EDGE_SCROLL_ZONE_PX) {
        const t = Math.max(0, dist / EDGE_SCROLL_ZONE_PX);
        return Math.max(1, Math.round(t * t * EDGE_SCROLL_EDGE_PX_PER_FRAME));
      }
      // Pointer is dragged past the edge: keep accelerating smoothly the further out it goes
      const overshoot = dist - EDGE_SCROLL_ZONE_PX;
      const boost = (overshoot / 140) * (EDGE_SCROLL_MAX_PX_PER_FRAME - EDGE_SCROLL_EDGE_PX_PER_FRAME);
      return Math.min(
        EDGE_SCROLL_MAX_PX_PER_FRAME,
        Math.round(EDGE_SCROLL_EDGE_PX_PER_FRAME + boost * 1.15)
      );
    };

    if (clientPos < minEdge + EDGE_SCROLL_ZONE_PX) {
      return -computeSpeed(minEdge + EDGE_SCROLL_ZONE_PX - clientPos);
    }
    if (clientPos > maxEdge - EDGE_SCROLL_ZONE_PX) {
      return computeSpeed(clientPos - (maxEdge - EDGE_SCROLL_ZONE_PX));
    }
    return 0;
  };

  // Collect snap candidate timestamps from playhead, whole seconds, clips, and compiled messages
  const getSnapTargets = (excludeIds: Set<string>): number[] => {
    if (!project || !compiled) return [0];
    const targets: number[] = [0, playheadSeconds];
    for (const c of project.timeline.clips) {
      if (excludeIds.has(c.id)) continue;
      targets.push(c.startTime, c.startTime + c.duration);
    }
    for (const ev of compiled.events) {
      if (excludeIds.has(ev.itemId)) continue;
      targets.push(ev.actionStartTime, ev.appearTime, ev.endTime);
    }
    return targets;
  };

  const applySnap = (
    rawTime: number,
    excludeIds: Set<string>,
    zoom: number,
    enabled: boolean
  ): { snapped: number; line: number | null } => {
    if (!enabled) return { snapped: rawTime, line: null };
    const thresholdSec = SNAP_THRESHOLD_PX / zoom;
    const targets = getSnapTargets(excludeIds);
    // Also snap to nearest whole second when lightly close
    targets.push(Math.round(rawTime));

    let bestDiff = thresholdSec + 0.0001;
    let bestTarget: number | null = null;
    for (const t of targets) {
      const diff = Math.abs(rawTime - t);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestTarget = t;
      }
    }
    if (bestTarget !== null) {
      return { snapped: Math.max(0, bestTarget), line: Math.max(0, bestTarget) };
    }
    return { snapped: Math.max(0, rawTime), line: null };
  };

  const dragDeltaRef = useRef(0);

  // Global pointer move/up handling for drag and trim operations
  useEffect(() => {
    if (!dragPreview || !project) return;
    const zoom = project.timeline.zoomPxPerSec;
    const snapEnabled = project.timeline.snapEnabled;
    const exclude = new Set(dragPreview.targetIds);
    dragDeltaRef.current = dragPreview.deltaSec;

    const startScrollLeft = scrollContainerRef.current?.scrollLeft ?? 0;
    lastPointerRef.current = { x: dragPreview.startClientX, y: 0 };

    const updateFromClientX = (clientX: number) => {
      const currScrollLeft = scrollContainerRef.current?.scrollLeft ?? startScrollLeft;
      const rawDelta = (clientX - dragPreview.startClientX + (currScrollLeft - startScrollLeft)) / zoom;
      let nextDelta = rawDelta;
      let activeLine: number | null = null;

      if (dragPreview.kind === 'move-clip' || dragPreview.kind === 'move-item') {
        const candStart = Math.max(0, dragPreview.originTime + rawDelta);
        const snappedStart = applySnap(candStart, exclude, zoom, snapEnabled);
        if (snappedStart.line !== null) {
          nextDelta = snappedStart.snapped - dragPreview.originTime;
          activeLine = snappedStart.line;
        } else {
          const candEnd = Math.max(0, dragPreview.originTime + dragPreview.originDuration + rawDelta);
          const snappedEnd = applySnap(candEnd, exclude, zoom, snapEnabled);
          if (snappedEnd.line !== null) {
            nextDelta = snappedEnd.snapped - (dragPreview.originTime + dragPreview.originDuration);
            activeLine = snappedEnd.line;
          }
        }
      } else if (dragPreview.edge === 'left') {
        const candLeft = Math.max(0, dragPreview.originTime + rawDelta);
        const snapped = applySnap(candLeft, exclude, zoom, snapEnabled);
        nextDelta = snapped.snapped - dragPreview.originTime;
        activeLine = snapped.line;
      } else if (dragPreview.edge === 'right') {
        const candRight = Math.max(0, dragPreview.originTime + dragPreview.originDuration + rawDelta);
        const snapped = applySnap(candRight, exclude, zoom, snapEnabled);
        nextDelta = snapped.snapped - (dragPreview.originTime + dragPreview.originDuration);
        activeLine = snapped.line;
      }

      dragDeltaRef.current = nextDelta;
      setSnapLineSec(activeLine);
      setDragPreview((prev) => (prev ? { ...prev, deltaSec: nextDelta } : null));
    };

    let active = true;
    let rafId = 0;
    const step = () => {
      if (!active) return;
      const scroller = scrollContainerRef.current;
      if (scroller) {
        const rect = scroller.getBoundingClientRect();
        const vx = getEdgeScrollVelocity(lastPointerRef.current.x, rect.left, rect.right);
        if (vx !== 0) {
          const prev = scroller.scrollLeft;
          scroller.scrollLeft = Math.max(0, scroller.scrollLeft + vx);
          if (scroller.scrollLeft !== prev) {
            setScrollLeft(scroller.scrollLeft);
            updateFromClientX(lastPointerRef.current.x);
          }
        }
      }
      rafId = window.requestAnimationFrame(step);
    };

    const onMove = (e: PointerEvent) => {
      lastPointerRef.current = { x: e.clientX, y: e.clientY };
      updateFromClientX(e.clientX);
    };

    const onUp = () => {
      active = false;
      window.cancelAnimationFrame(rafId);
      const state = useEditorStore.getState();
      const ripple = state.project?.timeline.rippleMode ?? false;
      const d = dragDeltaRef.current;

      if (Math.abs(d) >= 0.01) {
        if (dragPreview.kind === 'move-clip') {
          moveClips(dragPreview.targetIds, d, ripple);
        } else if (dragPreview.kind === 'trim-clip' && dragPreview.edge) {
          trimClip(dragPreview.targetId, dragPreview.edge, d);
        } else if (dragPreview.kind === 'move-item') {
          moveScriptItemTiming(dragPreview.targetId, d, ripple);
        } else if (dragPreview.kind === 'trim-item' && dragPreview.edge) {
          trimScriptItem(dragPreview.targetId, dragPreview.edge, d);
        }
      }

      dragDeltaRef.current = 0;
      setSnapLineSec(null);
      setDragPreview(null);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    rafId = window.requestAnimationFrame(step);
    return () => {
      active = false;
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [dragPreview?.kind, dragPreview?.targetId, dragPreview?.startClientX, project?.timeline.zoomPxPerSec, project?.timeline.snapEnabled]);

  if (!project || !compiled) return null;
  const { timeline } = project;
  const zoom = timeline.zoomPxPerSec;

  const maxClipEnd = timeline.clips.reduce(
    (max, c) => Math.max(max, c.startTime + c.duration),
    0
  );
  const customEndSec = project.settings.videoEndSeconds;
  const effectiveEndSec =
    endPreviewSec !== null
      ? endPreviewSec
      : getEffectiveDurationSec(compiled.durationSeconds, customEndSec);
  const contentEndSec = Math.max(compiled.durationSeconds, maxClipEnd, effectiveEndSec, 12);
  const durationSeconds = Math.ceil(contentEndSec + 6);
  const totalWidth = Math.max(960, Math.round(durationSeconds * zoom));

  // Virtualized horizontal range
  const visStartPx = Math.max(0, scrollLeft - VIRTUAL_OVERSCAN_PX);
  const visEndPx = scrollLeft + viewportWidth + VIRTUAL_OVERSCAN_PX;
  const visStartSec = visStartPx / zoom;
  const visEndSec = visEndPx / zoom;

  const majorStep = zoom >= 120 ? 1 : zoom >= 45 ? 2 : 5;
  const firstTick = Math.max(0, Math.floor(visStartSec / majorStep) * majorStep);
  const lastTick = Math.min(durationSeconds, Math.ceil(visEndSec / majorStep) * majorStep);
  const ticks: number[] = [];
  for (let s = firstTick; s <= lastTick; s += majorStep) {
    ticks.push(s);
  }

  const scrubFromClientX = (clientX: number) => {
    const el = laneAreaRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = clientX - rect.left;
    const rawSec = Math.max(0, Math.min(durationSeconds, x / zoom));
    setPlaying(false);
    setPlayhead(rawSec);
  };

  const applyBoxSelection = (box: BoxSelectState) => {
    const minX = Math.min(box.startX, box.currX);
    const maxX = Math.max(box.startX, box.currX);
    const minY = Math.min(box.startY, box.currY);
    const maxY = Math.max(box.startY, box.currY);

    const hitClips: string[] = [];
    const hitItems: string[] = [];

    for (let trackIdx = 0; trackIdx < TRACK_ORDER.length; trackIdx++) {
      const trackId = TRACK_ORDER[trackIdx];
      const track = timeline.tracks[trackId];
      if (track.locked) continue;

      const laneTop = RULER_HEIGHT_PX + trackIdx * LANE_HEIGHT_PX;
      const blockTop = laneTop + 4;
      const blockBottom = laneTop + LANE_HEIGHT_PX - 4;
      if (maxY < blockTop || minY > blockBottom) continue;

      if (trackId === 'messages') {
        for (const ev of compiled.events) {
          if (
            ev.kind !== 'message' &&
            ev.kind !== 'system' &&
            ev.kind !== 'react' &&
            ev.kind !== 'wait'
          ) {
            continue;
          }
          const evLeft = ev.actionStartTime * zoom;
          const evRight = Math.max(evLeft + 16, ev.endTime * zoom);
          if (maxX >= evLeft && minX <= evRight) {
            hitItems.push(ev.itemId);
          }
        }
      } else {
        for (const clip of timeline.clips) {
          if (clip.trackId !== trackId) continue;
          const clipLeft = clip.startTime * zoom;
          const clipRight = Math.max(clipLeft + 16, (clip.startTime + clip.duration) * zoom);
          if (maxX >= clipLeft && minX <= clipRight) {
            hitClips.push(clip.id);
          }
        }
      }
    }

    const nextItems = box.additive ? [...box.baseItemIds, ...hitItems] : hitItems;
    const nextClips = box.additive ? [...box.baseClipIds, ...hitClips] : hitClips;
    setSelection(nextItems, nextClips);
  };

  // Global edge auto-scroll + pointer tracking for ruler playhead scrub
  const startScrubLoop = (clientX: number, clientY: number) => {
    scrubbingRef.current = true;
    lastPointerRef.current = { x: clientX, y: clientY };
    scrubFromClientX(clientX);

    let rafId = 0;
    const step = () => {
      if (!scrubbingRef.current) return;
      const scroller = scrollContainerRef.current;
      if (scroller) {
        const rect = scroller.getBoundingClientRect();
        const vx = getEdgeScrollVelocity(lastPointerRef.current.x, rect.left, rect.right);
        if (vx !== 0) {
          const prev = scroller.scrollLeft;
          scroller.scrollLeft = Math.max(0, scroller.scrollLeft + vx);
          if (scroller.scrollLeft !== prev) {
            setScrollLeft(scroller.scrollLeft);
            scrubFromClientX(lastPointerRef.current.x);
          }
        }
      }
      rafId = window.requestAnimationFrame(step);
    };

    const onMove = (e: PointerEvent) => {
      lastPointerRef.current = { x: e.clientX, y: e.clientY };
      scrubFromClientX(e.clientX);
    };

    const onUp = () => {
      scrubbingRef.current = false;
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    rafId = window.requestAnimationFrame(step);
  };

  // Global edge auto-scroll + pointer tracking for marquee box select on empty lanes
  const startBoxSelect = (e: React.PointerEvent<HTMLDivElement>) => {
    const laneEl = laneAreaRef.current;
    if (!laneEl) return;
    const laneRect = laneEl.getBoundingClientRect();
    const maxY = RULER_HEIGHT_PX + TRACK_ORDER.length * LANE_HEIGHT_PX;
    const startX = Math.max(0, Math.min(totalWidth, e.clientX - laneRect.left));
    const startY = Math.max(RULER_HEIGHT_PX, Math.min(maxY, e.clientY - laneRect.top));

    const initial: BoxSelectState = {
      startX,
      startY,
      currX: startX,
      currY: startY,
      additive: e.shiftKey || e.metaKey || e.ctrlKey,
      baseItemIds: selectedItemIds,
      baseClipIds: selectedClipIds,
    };

    lastPointerRef.current = { x: e.clientX, y: e.clientY };
    boxMovedRef.current = false;
    boxSelectRef.current = initial;
    setBoxSelect(initial);

    let rafId = 0;

    const updateCurrFromPointer = (clientX: number, clientY: number) => {
      const curr = boxSelectRef.current;
      const el = laneAreaRef.current;
      if (!curr || !el) return;
      const r = el.getBoundingClientRect();
      const nextX = Math.max(0, Math.min(totalWidth, clientX - r.left));
      const nextY = Math.max(RULER_HEIGHT_PX, Math.min(maxY, clientY - r.top));
      const moved = Math.hypot(nextX - curr.startX, nextY - curr.startY) >= 4;
      if (moved) boxMovedRef.current = true;

      const updated: BoxSelectState = { ...curr, currX: nextX, currY: nextY };
      boxSelectRef.current = updated;
      setBoxSelect(updated);

      if (boxMovedRef.current) {
        applyBoxSelection(updated);
      }
    };

    const step = () => {
      if (!boxSelectRef.current) return;
      const scroller = scrollContainerRef.current;
      if (scroller) {
        const rect = scroller.getBoundingClientRect();
        const vx = getEdgeScrollVelocity(lastPointerRef.current.x, rect.left, rect.right);
        const vy = getEdgeScrollVelocity(
          lastPointerRef.current.y,
          rect.top + RULER_HEIGHT_PX,
          rect.bottom
        );
        let scrolled = false;
        if (vx !== 0) {
          const prevX = scroller.scrollLeft;
          scroller.scrollLeft = Math.max(0, scroller.scrollLeft + vx);
          if (scroller.scrollLeft !== prevX) {
            setScrollLeft(scroller.scrollLeft);
            scrolled = true;
          }
        }
        if (vy !== 0) {
          const prevY = scroller.scrollTop;
          scroller.scrollTop = Math.max(0, scroller.scrollTop + vy);
          if (scroller.scrollTop !== prevY) scrolled = true;
        }
        if (scrolled) {
          updateCurrFromPointer(lastPointerRef.current.x, lastPointerRef.current.y);
        }
      }
      rafId = window.requestAnimationFrame(step);
    };

    const onMove = (ev: PointerEvent) => {
      lastPointerRef.current = { x: ev.clientX, y: ev.clientY };
      updateCurrFromPointer(ev.clientX, ev.clientY);
    };

    const onUp = (ev: PointerEvent) => {
      const wasDrag = boxMovedRef.current;
      const wasAdditive = boxSelectRef.current?.additive ?? false;
      boxSelectRef.current = null;
      setBoxSelect(null);
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);

      if (!wasDrag) {
        if (!wasAdditive) clearSelection();
        scrubFromClientX(ev.clientX);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    rafId = window.requestAnimationFrame(step);
  };

  const handleRulerPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    startScrubLoop(event.clientX, event.clientY);
  };

  const startEndMarkerDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    draggingEndRef.current = true;
    lastPointerRef.current = { x: event.clientX, y: event.clientY };

    let latestSec = effectiveEndSec;
    const computeEndFromClientX = (clientX: number) => {
      const el = laneAreaRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const rawSec = Math.max(0.5, Math.min(durationSeconds, (clientX - rect.left) / zoom));
      const snapped = applySnap(rawSec, new Set(), zoom, timeline.snapEnabled);
      latestSec = Math.max(0.5, Math.round(snapped.snapped * 100) / 100);
      setSnapLineSec(snapped.line);
      setEndPreviewSec(latestSec);
    };

    computeEndFromClientX(event.clientX);

    let rafId = 0;
    const step = () => {
      if (!draggingEndRef.current) return;
      const scroller = scrollContainerRef.current;
      if (scroller) {
        const rect = scroller.getBoundingClientRect();
        const vx = getEdgeScrollVelocity(lastPointerRef.current.x, rect.left, rect.right);
        if (vx !== 0) {
          const prev = scroller.scrollLeft;
          scroller.scrollLeft = Math.max(0, scroller.scrollLeft + vx);
          if (scroller.scrollLeft !== prev) {
            setScrollLeft(scroller.scrollLeft);
            computeEndFromClientX(lastPointerRef.current.x);
          }
        }
      }
      rafId = window.requestAnimationFrame(step);
    };

    const onMove = (ev: PointerEvent) => {
      lastPointerRef.current = { x: ev.clientX, y: ev.clientY };
      computeEndFromClientX(ev.clientX);
    };

    const onUp = () => {
      draggingEndRef.current = false;
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setSnapLineSec(null);
      setEndPreviewSec(null);
      updateSettings('Set video end time', { videoEndSeconds: latestSec });
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    rafId = window.requestAnimationFrame(step);
  };

  const handleDropOnTrack = (trackId: TrackId, event: React.DragEvent<HTMLDivElement>) => {
    setDropHoverTrack(null);
    if (timeline.tracks[trackId].locked) {
      showToast('Unlock this track before dropping media.', { tone: 'error' });
      return;
    }
    const mediaId = event.dataTransfer.getData('application/x-mvs-media-id');
    const mediaKind = event.dataTransfer.getData('application/x-mvs-media-kind');
    if (!mediaId) return;

    const targetTrack = getClipTrackForMediaKind(mediaKind);
    if (!targetTrack || targetTrack !== trackId) return;

    const found = mediaItems.find((m) => m.id === mediaId);
    if (!found) return;
    event.preventDefault();

    const laneRect = laneAreaRef.current?.getBoundingClientRect();
    const rawDropSec = laneRect ? Math.max(0, (event.clientX - laneRect.left) / zoom) : 0;
    const snapped = applySnap(rawDropSec, new Set(), zoom, timeline.snapEnabled);
    const startSec = trackId === 'background' ? 0 : Math.round(snapped.snapped * 100) / 100;
    const sourceDur = found.duration_ms ? Math.max(0.5, found.duration_ms / 1000) : 10;

    if (trackId === 'background') {
      updateSettings(`Set background to ${found.name}`, {
        backgroundMediaId: found.id,
      });
      // Replace any existing background clip so timeline stays in sync
      const existingBg = timeline.clips.filter((c) => c.trackId === 'background').map((c) => c.id);
      if (existingBg.length > 0) deleteClips(existingBg);
      const clipDur = Math.max(compiled.durationSeconds || sourceDur, Math.min(sourceDur, 180));
      addClip({
        id: `clip_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
        trackId: 'background',
        mediaId: found.id,
        name: found.name,
        startTime: 0,
        duration: Math.round(clipDur * 100) / 100,
        sourceOffset: 0,
        sourceDuration: Math.round(sourceDur * 100) / 100,
        volume: 1,
        fadeIn: 0,
        fadeOut: 0,
        loop: project.settings.backgroundLoop,
        muted: project.settings.backgroundMuted,
      });
      return;
    }

    const newClip: TimelineClip = {
      id: `clip_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      trackId,
      mediaId: found.id,
      name: found.name,
      startTime: startSec,
      duration: Math.round(sourceDur * 100) / 100,
      sourceOffset: 0,
      sourceDuration: Math.round(sourceDur * 100) / 100,
      volume: trackId === 'music' ? 0.35 : 0.85,
      fadeIn: trackId === 'music' ? 0.4 : 0,
      fadeOut: trackId === 'music' ? 0.8 : 0,
      loop: trackId === 'music',
      muted: false,
    };
    addClip(newClip);
    showToast(`Added "${found.name}" to ${timeline.tracks[trackId].label}`);
  };

  const hasSelection = selectedItemIds.length > 0 || selectedClipIds.length > 0;

  return (
    <section
      aria-label="Timeline"
      className="relative flex h-full w-full flex-col overflow-hidden bg-[#141416]"
    >
      {/* Timeline toolbar */}
      <div className="flex h-[72px] shrink-0 flex-col justify-center gap-1 border-b border-[#232327] px-2 sm:h-[32px] sm:flex-row sm:items-center sm:justify-between sm:gap-2 sm:px-3">
        <div className="flex min-w-0 items-center gap-1 overflow-x-auto sm:gap-1.5 sm:overflow-visible">
          <span className="hidden text-[11px] font-medium text-[#8E8E93] sm:inline">Timeline</span>
          <span className="mx-0.5 hidden h-3 w-[1px] bg-[#232327] sm:block" aria-hidden="true" />
          <Tooltip label="Snap to edges and playhead" side="top">
            <button
              type="button"
              aria-pressed={timeline.snapEnabled}
              onClick={() => setTimelineOption('snapEnabled', !timeline.snapEnabled)}
              className={`flex h-11 shrink-0 items-center gap-1 rounded-[4px] px-2 text-[11px] font-medium transition-colors duration-[120ms] sm:h-[22px] ${
                timeline.snapEnabled
                  ? 'bg-[#252529] text-[#F2F2F3]'
                  : 'text-[#8E8E93] hover:text-[#F2F2F3]'
              }`}
            >
              <Magnet size={12} />
              Snap
            </button>
          </Tooltip>
          <Tooltip label="Ripple mode (shift following items)" side="top">
            <button
              type="button"
              aria-pressed={timeline.rippleMode}
              onClick={() => setTimelineOption('rippleMode', !timeline.rippleMode)}
              className={`flex h-11 shrink-0 items-center gap-1 rounded-[4px] px-2 text-[11px] font-medium transition-colors duration-[120ms] sm:h-[22px] ${
                timeline.rippleMode
                  ? 'bg-[#FFFFFF] text-[#0B0B0C]'
                  : 'text-[#8E8E93] hover:text-[#F2F2F3]'
              }`}
            >
              Ripple
            </button>
          </Tooltip>

          <span className="mx-0.5 hidden h-3 w-[1px] bg-[#232327] sm:block" aria-hidden="true" />

          <IconButton
            label="Split at playhead"
            shortcut="S"
            tooltipSide="top"
            className="h-11 w-11 sm:h-[22px] sm:w-[22px]"
            onClick={() => {
              const res = splitAtPlayhead();
              if (!res.ok) showToast(res.message, { tone: 'error' });
            }}
          >
            <Scissors size={12} />
          </IconButton>
          <IconButton
            label="Duplicate selected"
            shortcut="Ctrl+D"
            tooltipSide="top"
            disabled={!hasSelection}
            className="h-11 w-11 sm:h-[22px] sm:w-[22px]"
            onClick={() => duplicateSelected()}
          >
            <Copy size={12} />
          </IconButton>
          <IconButton
            label="Delete selected"
            shortcut="Del"
            tooltipSide="top"
            disabled={!hasSelection}
            className="h-11 w-11 sm:h-[22px] sm:w-[22px]"
            onClick={() => deleteSelected()}
          >
            <Trash size={12} />
          </IconButton>

          {customEndSec !== null && (
            <>
              <span className="mx-0.5 hidden h-3 w-[1px] bg-[#232327] sm:block" aria-hidden="true" />
              <button
                type="button"
                onClick={() => updateSettings('Reset video end time', { videoEndSeconds: null })}
                title="Reset video end to auto"
                className="flex h-11 shrink-0 items-center gap-1 rounded-[4px] bg-[#252529] px-2 tabular-nums text-[10.5px] font-medium text-[#F2F2F3] transition-colors hover:bg-[#2F2F35] sm:h-[22px]"
              >
                <span>End {effectiveEndSec.toFixed(1)}s</span>
                <ArrowCounterClockwise size={10} className="text-[#8E8E93]" />
              </button>
            </>
          )}
        </div>

        <label className="flex h-8 shrink-0 items-center justify-end gap-2 sm:h-auto">
          <span className="text-[11px] text-[#8E8E93]">Zoom</span>
          <input
            type="range"
            min={20}
            max={240}
            step={5}
            value={zoom}
            onChange={(e) => setTimelineOption('zoomPxPerSec', Number(e.target.value))}
            aria-label="Timeline zoom"
            className="h-8 w-[min(48vw,180px)] cursor-pointer appearance-none rounded-full bg-[#2C2C31] accent-white sm:h-1 sm:w-[96px]"
          />
          <span className="w-[46px] text-right tabular-nums text-[11px] text-[#8E8E93]">
            {zoom}px/s
          </span>
        </label>
      </div>

      {/* Track headers + scrollable ruler/lanes */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Track headers column */}
        <div className="flex w-[156px] shrink-0 flex-col border-r border-[#232327] bg-[#141416] sm:w-[196px]">
          <div className="h-[24px] shrink-0 border-b border-[#232327]" />
          <div className="flex-1 overflow-y-auto">
            {TRACK_ORDER.map((id) => {
              const track = timeline.tracks[id];
              return (
                <div
                  key={id}
                  className="flex h-[32px] items-center justify-between gap-1 border-b border-[#1E1E22] px-1.5 sm:gap-2 sm:px-2.5"
                >
                  <span
                    className={`min-w-0 truncate text-[10px] sm:text-[11px] ${
                      track.hidden || track.muted ? 'text-[#55555A]' : 'text-[#F2F2F3]'
                    }`}
                  >
                    <span className="sm:hidden">{MOBILE_TRACK_LABELS[id]}</span>
                    <span className="hidden sm:inline">{track.label}</span>
                  </span>

                  <div className="flex shrink-0 items-center gap-0.5">
                    <Tooltip label={track.muted ? 'Unmute track' : 'Mute track'} side="top">
                      <button
                        type="button"
                        aria-label={`${track.muted ? 'Unmute' : 'Mute'} ${track.label}`}
                        aria-pressed={track.muted}
                        onClick={() => updateTrack(id, { muted: !track.muted })}
                        className={`flex h-6 w-6 items-center justify-center rounded-[4px] transition-colors sm:h-5 sm:w-5 ${
                          track.muted
                            ? 'bg-[#2E2E33] text-[#F2F2F3]'
                            : 'text-[#8E8E93] hover:bg-[#252529] hover:text-[#F2F2F3]'
                        }`}
                      >
                        {track.muted ? <SpeakerSlash size={11} /> : <SpeakerHigh size={11} />}
                      </button>
                    </Tooltip>

                    <Tooltip label={track.solo ? 'Unsolo track' : 'Solo track'} side="top">
                      <button
                        type="button"
                        aria-label={`${track.solo ? 'Unsolo' : 'Solo'} ${track.label}`}
                        aria-pressed={track.solo}
                        onClick={() => updateTrack(id, { solo: !track.solo })}
                        className={`flex h-6 w-6 items-center justify-center rounded-[4px] text-[10px] font-medium transition-colors sm:h-5 sm:w-5 ${
                          track.solo
                            ? 'bg-[#FFFFFF] text-[#0B0B0C]'
                            : 'text-[#8E8E93] hover:bg-[#252529] hover:text-[#F2F2F3]'
                        }`}
                      >
                        S
                      </button>
                    </Tooltip>

                    <Tooltip label={track.locked ? 'Unlock track' : 'Lock track'} side="top">
                      <button
                        type="button"
                        aria-label={`${track.locked ? 'Unlock' : 'Lock'} ${track.label}`}
                        aria-pressed={track.locked}
                        onClick={() => updateTrack(id, { locked: !track.locked })}
                        className={`flex h-6 w-6 items-center justify-center rounded-[4px] transition-colors sm:h-5 sm:w-5 ${
                          track.locked
                            ? 'bg-[#2E2E33] text-[#F2F2F3]'
                            : 'text-[#8E8E93] hover:bg-[#252529] hover:text-[#F2F2F3]'
                        }`}
                      >
                        {track.locked ? <LockSimple size={11} /> : <LockSimpleOpen size={11} />}
                      </button>
                    </Tooltip>

                    <Tooltip label={track.hidden ? 'Show track' : 'Hide track'} side="top">
                      <button
                        type="button"
                        aria-label={`${track.hidden ? 'Show' : 'Hide'} ${track.label}`}
                        aria-pressed={track.hidden}
                        onClick={() => updateTrack(id, { hidden: !track.hidden })}
                        className={`flex h-6 w-6 items-center justify-center rounded-[4px] transition-colors sm:h-5 sm:w-5 ${
                          track.hidden
                            ? 'bg-[#2E2E33] text-[#F2F2F3]'
                            : 'text-[#8E8E93] hover:bg-[#252529] hover:text-[#F2F2F3]'
                        }`}
                      >
                        {track.hidden ? <EyeSlash size={11} /> : <Eye size={11} />}
                      </button>
                    </Tooltip>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Ruler + virtualized track lanes */}
        <div
          ref={scrollContainerRef}
          onScroll={(e) => setScrollLeft(e.currentTarget.scrollLeft)}
          className="flex-1 overflow-auto bg-[#0F0F11]"
        >
          <div
            ref={laneAreaRef}
            style={{ width: `${totalWidth}px` }}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              if (e.target === e.currentTarget) {
                e.preventDefault();
                startBoxSelect(e);
              }
            }}
            className="relative min-h-full"
          >
            {/* Scrubbable time ruler */}
            <div
              role="slider"
              aria-label="Timeline playhead"
              aria-valuemin={0}
              aria-valuemax={Math.round(contentEndSec * 100) / 100}
              aria-valuenow={Math.round(playheadSeconds * 100) / 100}
              tabIndex={0}
              onPointerDown={handleRulerPointerDown}
              className="sticky top-0 z-10 h-[24px] cursor-ew-resize select-none border-b border-[#232327] bg-[#141416]"
            >
              {ticks.map((sec) => (
                <div
                  key={sec}
                  style={{ left: `${sec * zoom}px` }}
                  className="pointer-events-none absolute bottom-0 flex flex-col items-start pl-1"
                >
                  <span className="tabular-nums text-[10px] leading-none text-[#8E8E93]">
                    {String(Math.floor(sec / 60)).padStart(2, '0')}:
                    {String(sec % 60).padStart(2, '0')}
                  </span>
                  <div className="mt-1 h-[6px] w-[1px] bg-[#2C2C31]" />
                </div>
              ))}

              {/* Draggable video end marker handle on ruler */}
              {effectiveEndSec > 0 && (
                <div
                  role="slider"
                  aria-label="Video end time"
                  aria-valuemin={0.5}
                  aria-valuemax={durationSeconds}
                  aria-valuenow={Math.round(effectiveEndSec * 100) / 100}
                  tabIndex={0}
                  title="Drag to set video end · Double-click to reset"
                  onPointerDown={startEndMarkerDrag}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    updateSettings('Reset video end time', { videoEndSeconds: null });
                  }}
                  style={{ left: `${effectiveEndSec * zoom}px` }}
                  className="absolute inset-y-0 z-20 flex -translate-x-full cursor-ew-resize items-start"
                >
                  <div
                    className={`mt-[2px] flex h-[18px] items-center rounded-l-[3px] px-1.5 text-[9.5px] font-semibold tracking-tight transition-colors ${
                      customEndSec !== null || endPreviewSec !== null
                        ? 'bg-[#FFFFFF] text-[#0B0B0C]'
                        : 'bg-[#2E2E33] text-[#F2F2F3] hover:bg-[#3A3A41]'
                    }`}
                  >
                    End
                  </div>
                </div>
              )}
            </div>

            {/* Track lanes */}
            {TRACK_ORDER.map((id) => {
              const track = timeline.tracks[id];
              const isDropTarget = dropHoverTrack === id;

              // Legacy fallback background clip when backgroundMediaId is set without explicit TimelineClip
              const hasExplicitBgClips = timeline.clips.some((c) => c.trackId === 'background');
              const activeBg =
                id === 'background' && !hasExplicitBgClips && project.settings.backgroundMediaId
                  ? mediaItems.find((m) => m.id === project.settings.backgroundMediaId) ?? null
                  : null;
              const bgFallbackDurationSec = activeBg
                ? Math.max(
                    compiled.durationSeconds || 10,
                    activeBg.duration_ms ? activeBg.duration_ms / 1000 : 10
                  )
                : 0;

              // Virtualized clips on this lane
              const laneClips =
                id === 'background' || id === 'music' || id === 'sfx' || id === 'voice'
                  ? timeline.clips.filter((c) => {
                      if (c.trackId !== id) return false;
                      return c.startTime + c.duration >= visStartSec && c.startTime <= visEndSec;
                    })
                  : [];

              return (
                <div
                  key={id}
                  onDragOver={(e) => {
                    if (
                      (id === 'background' || id === 'music' || id === 'sfx' || id === 'voice') &&
                      e.dataTransfer.types.includes('application/x-mvs-media-id')
                    ) {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'copy';
                      if (dropHoverTrack !== id) setDropHoverTrack(id);
                    }
                  }}
                  onDragLeave={() => {
                    if (dropHoverTrack === id) setDropHoverTrack(null);
                  }}
                  onDrop={(e) => handleDropOnTrack(id, e)}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    if (e.target === e.currentTarget) {
                      e.preventDefault();
                      startBoxSelect(e);
                    }
                  }}
                  className={`relative h-[32px] border-b border-[#1A1A1E] transition-colors ${
                    track.hidden ? 'opacity-35' : track.locked ? 'bg-[#121215]' : ''
                  } ${isDropTarget ? 'bg-[#1E1E24]' : ''}`}
                >
                  {/* Fallback background media bar */}
                  {activeBg && (
                    <div
                      style={{
                        left: 0,
                        width: `${Math.max(48, Math.min(totalWidth, bgFallbackDurationSec * zoom))}px`,
                      }}
                      className="pointer-events-none absolute top-[4px] flex h-[24px] items-center overflow-hidden rounded-[4px] bg-[#1F242C] text-[10.5px] text-[#E5E7EB]"
                    >
                      {activeBg.thumbnail_data_url && (
                        <div
                          aria-hidden="true"
                          className="absolute inset-0 opacity-35"
                          style={{
                            backgroundImage: `url(${activeBg.thumbnail_data_url})`,
                            backgroundRepeat: 'repeat-x',
                            backgroundSize: 'auto 24px',
                          }}
                        />
                      )}
                      <span className="relative truncate px-2">{activeBg.name}</span>
                    </div>
                  )}

                  {/* Draggable, trimmable TimelineClips (Background / Music / SFX / Voice) */}
                  {laneClips.map((clip) => {
                    const selected = selectedClipIds.includes(clip.id);
                    const isMoving =
                      dragPreview?.kind === 'move-clip' && dragPreview.targetIds.includes(clip.id);
                    const isTrimming =
                      dragPreview?.kind === 'trim-clip' && dragPreview.targetId === clip.id;

                    let renderStart = clip.startTime;
                    let renderDur = clip.duration;
                    if (isMoving && dragPreview) {
                      renderStart = Math.max(0, clip.startTime + dragPreview.deltaSec);
                    } else if (isTrimming && dragPreview) {
                      if (dragPreview.edge === 'left') {
                        const maxD = clip.duration - 0.1;
                        const minD = -Math.min(clip.startTime, clip.sourceOffset);
                        const d = Math.max(minD, Math.min(maxD, dragPreview.deltaSec));
                        renderStart = Math.max(0, clip.startTime + d);
                        renderDur = Math.max(0.1, clip.duration - d);
                      } else {
                        const maxDur = clip.loop
                          ? 3600
                          : Math.max(0.1, clip.sourceDuration - clip.sourceOffset);
                        renderDur = Math.max(0.1, Math.min(maxDur, clip.duration + dragPreview.deltaSec));
                      }
                    }

                    const leftPx = renderStart * zoom;
                    const widthPx = Math.max(16, renderDur * zoom);
                    const media = clip.mediaId
                      ? mediaItems.find((m) => m.id === clip.mediaId) ?? null
                      : null;

                    const clipTone = selected
                      ? 'bg-[#FFFFFF] text-[#0B0B0C]'
                      : clip.trackId === 'background'
                      ? 'bg-[#1F242C] text-[#E5E7EB] hover:bg-[#272D37]'
                      : clip.trackId === 'music'
                      ? 'bg-[#202624] text-[#D8E5DF] hover:bg-[#28312E]'
                      : clip.trackId === 'sfx'
                      ? 'bg-[#292420] text-[#E9DFD6] hover:bg-[#332D27]'
                      : 'bg-[#25232A] text-[#E3DFEC] hover:bg-[#2E2B35]';

                    return (
                      <div
                        key={clip.id}
                        role="button"
                        tabIndex={0}
                        onPointerDown={(e) => {
                          if (e.button !== 0) return;
                          e.stopPropagation();
                          if (track.locked) {
                            showToast('Track is locked.', { tone: 'error' });
                            return;
                          }
                          const additive = e.shiftKey || e.metaKey || e.ctrlKey;
                          selectClip(clip.id, additive);
                          const ids =
                            !additive && selectedClipIds.includes(clip.id)
                              ? selectedClipIds
                              : additive
                              ? Array.from(new Set([...selectedClipIds, clip.id]))
                              : [clip.id];
                          setDragPreview({
                            kind: 'move-clip',
                            targetId: clip.id,
                            targetIds: ids,
                            startClientX: e.clientX,
                            originTime: clip.startTime,
                            originDuration: clip.duration,
                            deltaSec: 0,
                          });
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          selectClip(clip.id, false);
                          setContextMenu({ x: e.clientX, y: e.clientY, kind: 'clip', id: clip.id });
                        }}
                        style={{ left: `${leftPx}px`, width: `${widthPx}px` }}
                        className={`group absolute top-[4px] flex h-[24px] cursor-grab select-none items-center overflow-hidden rounded-[4px] text-[10.5px] active:cursor-grabbing ${clipTone} ${
                          clip.muted ? 'opacity-50' : ''
                        }`}
                      >
                        {/* Video thumbnail filmstrip */}
                        {clip.trackId === 'background' && media?.thumbnail_data_url && (
                          <div
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-0 opacity-35"
                            style={{
                              backgroundImage: `url(${media.thumbnail_data_url})`,
                              backgroundRepeat: 'repeat-x',
                              backgroundSize: 'auto 24px',
                            }}
                          />
                        )}

                        {/* Audio waveform canvas */}
                        {clip.trackId !== 'background' && (
                          <WaveformCanvas
                            mediaId={clip.mediaId}
                            sourceOffset={clip.sourceOffset}
                            sourceDuration={clip.sourceDuration}
                            duration={renderDur}
                            loop={clip.loop}
                            selected={selected}
                          />
                        )}

                        {/* Fade indicators */}
                        {clip.fadeIn > 0 && (
                          <div
                            aria-hidden="true"
                            style={{ width: `${Math.min(widthPx * 0.45, clip.fadeIn * zoom)}px` }}
                            className="pointer-events-none absolute inset-y-0 left-0 border-r border-white/25 bg-black/25"
                          />
                        )}
                        {clip.fadeOut > 0 && (
                          <div
                            aria-hidden="true"
                            style={{ width: `${Math.min(widthPx * 0.45, clip.fadeOut * zoom)}px` }}
                            className="pointer-events-none absolute inset-y-0 right-0 border-l border-white/25 bg-black/25"
                          />
                        )}

                        {/* Left trim handle */}
                        <div
                          onPointerDown={(e) => {
                            if (e.button !== 0 || track.locked) return;
                            e.stopPropagation();
                            selectClip(clip.id, false);
                            setDragPreview({
                              kind: 'trim-clip',
                              targetId: clip.id,
                              targetIds: [clip.id],
                              edge: 'left',
                              startClientX: e.clientX,
                              originTime: clip.startTime,
                              originDuration: clip.duration,
                              deltaSec: 0,
                            });
                          }}
                          className="absolute inset-y-0 left-0 z-10 w-[6px] cursor-ew-resize opacity-0 transition-opacity hover:bg-white/40 group-hover:opacity-100"
                        />

                        <span className="relative truncate px-2 font-medium">{clip.name}</span>

                        {/* Right trim handle */}
                        <div
                          onPointerDown={(e) => {
                            if (e.button !== 0 || track.locked) return;
                            e.stopPropagation();
                            selectClip(clip.id, false);
                            setDragPreview({
                              kind: 'trim-clip',
                              targetId: clip.id,
                              targetIds: [clip.id],
                              edge: 'right',
                              startClientX: e.clientX,
                              originTime: clip.startTime,
                              originDuration: clip.duration,
                              deltaSec: 0,
                            });
                          }}
                          className="absolute inset-y-0 right-0 z-10 w-[6px] cursor-ew-resize opacity-0 transition-opacity hover:bg-white/40 group-hover:opacity-100"
                        />
                      </div>
                    );
                  })}

                  {/* Messages track: virtualized, draggable & trimmable compiled events */}
                  {id === 'messages' &&
                    compiled.events
                      .filter(
                        (ev) =>
                          (ev.kind === 'message' || ev.kind === 'system' || ev.kind === 'react' || ev.kind === 'wait') &&
                          ev.endTime >= visStartSec &&
                          ev.actionStartTime <= visEndSec
                      )
                      .map((ev) => {
                        const scriptItem = project.script.timeline.find((it) => it.id === ev.itemId);
                        const hasOverride = Boolean(
                          scriptItem &&
                            (scriptItem.delay !== undefined ||
                              scriptItem.hold !== undefined ||
                              ((scriptItem.kind === 'text' || scriptItem.kind === 'image') &&
                                scriptItem.typing !== undefined))
                        );

                        const isMoving =
                          dragPreview?.kind === 'move-item' && dragPreview.targetId === ev.itemId;
                        const isTrimming =
                          dragPreview?.kind === 'trim-item' && dragPreview.targetId === ev.itemId;

                        let renderStart = ev.actionStartTime;
                        let renderEnd = ev.endTime;
                        if (isMoving && dragPreview) {
                          const shifted = Math.max(0, ev.actionStartTime + dragPreview.deltaSec);
                          const dur = ev.endTime - ev.actionStartTime;
                          renderStart = shifted;
                          renderEnd = shifted + dur;
                        } else if (isTrimming && dragPreview) {
                          if (dragPreview.edge === 'left') {
                            renderStart = Math.min(ev.appearTime, Math.max(0, ev.actionStartTime + dragPreview.deltaSec));
                          } else {
                            renderEnd = Math.max(ev.appearTime + 0.1, ev.endTime + dragPreview.deltaSec);
                          }
                        }

                        const left = renderStart * zoom;
                        const width = Math.max(16, (renderEnd - renderStart) * zoom);
                        const typingW = Math.max(0, (ev.appearTime - renderStart) * zoom);
                        const selected = selectedItemIds.includes(ev.itemId);
                        const label =
                          ev.kind === 'message'
                            ? ev.text ?? ev.image ?? 'Message'
                            : ev.kind === 'system'
                            ? ev.systemText ?? 'System'
                            : ev.kind === 'wait'
                            ? `Wait ${ev.holdDuration.toFixed(1)}s`
                            : `React: ${ev.reaction ?? ''}`;

                        return (
                          <div
                            key={ev.id}
                            role="button"
                            tabIndex={0}
                            onPointerDown={(e) => {
                              if (e.button !== 0) return;
                              e.stopPropagation();
                              const additive = e.shiftKey || e.metaKey || e.ctrlKey;
                              selectItem(ev.itemId, additive);
                              setPlaying(false);
                              setPlayhead(ev.appearTime);

                              if (track.locked || ev.kind === 'wait') return;
                              setDragPreview({
                                kind: 'move-item',
                                targetId: ev.itemId,
                                targetIds: [ev.itemId],
                                startClientX: e.clientX,
                                originTime: ev.actionStartTime,
                                originDuration: ev.endTime - ev.actionStartTime,
                                deltaSec: 0,
                              });
                            }}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              selectItem(ev.itemId, false);
                              setContextMenu({
                                x: e.clientX,
                                y: e.clientY,
                                kind: 'item',
                                id: ev.itemId,
                              });
                            }}
                            style={{ left: `${left}px`, width: `${width}px` }}
                            className={`group absolute top-[4px] flex h-[24px] cursor-grab select-none items-center overflow-hidden rounded-[4px] text-left text-[10.5px] active:cursor-grabbing ${
                              selected
                                ? 'bg-[#FFFFFF] text-[#0B0B0C]'
                                : ev.kind === 'wait'
                                ? 'bg-[#1A1A1E] text-[#8E8E93] hover:bg-[#232328]'
                                : 'bg-[#252529] text-[#F2F2F3] hover:bg-[#2E2E33]'
                            }`}
                          >
                            {/* Left trim handle (typing duration) */}
                            {!track.locked && (ev.kind === 'message' || ev.kind === 'wait') && (
                              <div
                                onPointerDown={(e) => {
                                  if (e.button !== 0) return;
                                  e.stopPropagation();
                                  selectItem(ev.itemId, false);
                                  setDragPreview({
                                    kind: 'trim-item',
                                    targetId: ev.itemId,
                                    targetIds: [ev.itemId],
                                    edge: 'left',
                                    startClientX: e.clientX,
                                    originTime: ev.actionStartTime,
                                    originDuration: ev.endTime - ev.actionStartTime,
                                    deltaSec: 0,
                                  });
                                }}
                                className="absolute inset-y-0 left-0 z-10 w-[5px] cursor-ew-resize opacity-0 transition-opacity hover:bg-white/40 group-hover:opacity-100"
                              />
                            )}

                            {ev.kind === 'message' && typingW > 2 && (
                              <span
                                style={{ width: `${typingW}px` }}
                                className={`pointer-events-none h-full shrink-0 ${
                                  selected ? 'bg-black/20' : 'bg-white/10'
                                }`}
                              />
                            )}
                            <span className="pointer-events-none truncate px-1.5">{label}</span>

                            {hasOverride && (
                              <span
                                title="Manual timing override"
                                className={`pointer-events-none mr-1.5 h-[4px] w-[4px] shrink-0 rounded-full ${
                                  selected ? 'bg-[#0B0B0C]/60' : 'bg-white/60'
                                }`}
                              />
                            )}

                            {/* Right trim handle (hold duration) */}
                            {!track.locked && (ev.kind === 'message' || ev.kind === 'wait') && (
                              <div
                                onPointerDown={(e) => {
                                  if (e.button !== 0) return;
                                  e.stopPropagation();
                                  selectItem(ev.itemId, false);
                                  setDragPreview({
                                    kind: 'trim-item',
                                    targetId: ev.itemId,
                                    targetIds: [ev.itemId],
                                    edge: 'right',
                                    startClientX: e.clientX,
                                    originTime: ev.actionStartTime,
                                    originDuration: ev.endTime - ev.actionStartTime,
                                    deltaSec: 0,
                                  });
                                }}
                                className="absolute inset-y-0 right-0 z-10 w-[5px] cursor-ew-resize opacity-0 transition-opacity hover:bg-white/40 group-hover:opacity-100"
                              />
                            )}
                          </div>
                        );
                      })}

                </div>
              );
            })}

            {/* Marquee box select rectangle */}
            {boxSelect && boxMovedRef.current && (
              <div
                aria-hidden="true"
                style={{
                  left: `${Math.min(boxSelect.startX, boxSelect.currX)}px`,
                  top: `${Math.min(boxSelect.startY, boxSelect.currY)}px`,
                  width: `${Math.abs(boxSelect.currX - boxSelect.startX)}px`,
                  height: `${Math.abs(boxSelect.currY - boxSelect.startY)}px`,
                }}
                className="pointer-events-none absolute z-30 rounded-[2px] border border-white/55 bg-white/10"
              />
            )}

            {/* Visualized trimmed-out region after video end marker */}
            {effectiveEndSec > 0 && effectiveEndSec * zoom < totalWidth && (
              <div
                aria-hidden="true"
                style={{ left: `${effectiveEndSec * zoom}px` }}
                className="pointer-events-none absolute inset-y-0 right-0 z-[15] border-l border-dashed border-white/75 bg-black/55"
              />
            )}

            {/* Magnetic snap guide line */}
            {snapLineSec !== null && (
              <div
                style={{ left: `${snapLineSec * zoom}px` }}
                className="pointer-events-none absolute inset-y-0 z-20 w-[1px] border-l border-dashed border-white/75"
              />
            )}

            {/* Playhead cursor */}
            <div
              style={{ left: `${playheadSeconds * zoom}px` }}
              className="pointer-events-none absolute inset-y-0 z-20 w-[1px] bg-white"
            >
              <div className="absolute -left-[4px] top-0 h-[8px] w-[9px] rounded-b-[2px] bg-white" />
            </div>
          </div>
        </div>
      </div>

      {/* Right-click context menu */}
      {contextMenu && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          style={{
            position: 'fixed',
            left: Math.min(contextMenu.x, window.innerWidth - 180),
            top: Math.min(contextMenu.y, window.innerHeight - 180),
          }}
          className="z-50 flex w-[168px] flex-col rounded-[6px] bg-[#1C1C1F] p-1 shadow-xl ring-1 ring-[#2C2C31]"
        >
          <button
            type="button"
            onClick={() => {
              const res = splitAtPlayhead();
              if (!res.ok) showToast(res.message, { tone: 'error' });
              setContextMenu(null);
            }}
            className="flex h-[28px] items-center gap-2 rounded-[4px] px-2 text-left text-[12px] text-[#F2F2F3] hover:bg-[#2A2A2F]"
          >
            <Scissors size={13} />
            Split at playhead
          </button>
          <button
            type="button"
            onClick={() => {
              duplicateSelected();
              setContextMenu(null);
            }}
            className="flex h-[28px] items-center gap-2 rounded-[4px] px-2 text-left text-[12px] text-[#F2F2F3] hover:bg-[#2A2A2F]"
          >
            <Copy size={13} />
            Duplicate
          </button>

          {contextMenu.kind === 'clip' && (() => {
            const clip = timeline.clips.find((c) => c.id === contextMenu.id);
            if (!clip) return null;
            return (
              <button
                type="button"
                onClick={() => {
                  updateClip(clip.id, { muted: !clip.muted });
                  setContextMenu(null);
                }}
                className="flex h-[28px] items-center gap-2 rounded-[4px] px-2 text-left text-[12px] text-[#F2F2F3] hover:bg-[#2A2A2F]"
              >
                {clip.muted ? <SpeakerHigh size={13} /> : <SpeakerSlash size={13} />}
                {clip.muted ? 'Unmute clip' : 'Mute clip'}
              </button>
            );
          })()}

          {contextMenu.kind === 'item' && (
            <button
              type="button"
              onClick={() => {
                resetItemTiming([contextMenu.id]);
                setContextMenu(null);
              }}
              className="flex h-[28px] items-center gap-2 rounded-[4px] px-2 text-left text-[12px] text-[#F2F2F3] hover:bg-[#2A2A2F]"
            >
              <ArrowCounterClockwise size={13} />
              Reset timing
            </button>
          )}

          <div className="my-1 h-[1px] bg-[#2A2A2F]" />
          <button
            type="button"
            onClick={() => {
              if (contextMenu.kind === 'clip') deleteClips([contextMenu.id]);
              else deleteScriptItem(contextMenu.id);
              setContextMenu(null);
            }}
            className="flex h-[28px] items-center gap-2 rounded-[4px] px-2 text-left text-[12px] text-[#E06C6C] hover:bg-[#2E1F21]"
          >
            <Trash size={13} />
            Delete
          </button>
        </div>
      )}
    </section>
  );
}
