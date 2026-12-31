import { create } from 'zustand';
import { AUTOSAVE_DEBOUNCE_MS, MAX_UNDO_HISTORY } from '../config/app.ts';
import { compileTimeline } from '../engine/compiler.ts';
import { getRepository, ProjectConflictError } from '../lib/repository.ts';
import { getCompileOptionsForProject, realignVoiceClips } from '../lib/voiceUtils.ts';
import type {
  ProjectRecord,
  ProjectSettings,
  SaveStatus,
  ScriptItem,
  ScriptPerson,
  TimelineClip,
  TimelineData,
  TrackId,
  TrackState,
  VoiceClipMeta,
} from '../types/project.ts';
import type { AuthMode } from './authStore.ts';

export interface EditorSnapshot {
  title: string;
  script: ProjectRecord['script'];
  settings: ProjectSettings;
  timeline: TimelineData;
}

export interface HistoryEntry {
  id: string;
  label: string;
  timestamp: number;
  before: EditorSnapshot;
  after: EditorSnapshot;
}

export type PreviewZoom = 'fit' | 0.5 | 0.75 | 1;

interface EditorState {
  project: ProjectRecord | null;
  authMode: AuthMode;
  history: HistoryEntry[];
  historyIndex: number; // -1 means initial state, otherwise index into history
  saveStatus: SaveStatus;
  saveError: string | null;
  conflictProject: ProjectRecord | null;
  previewZoom: PreviewZoom;
  selectedItemId: string | null;
  selectedItemIds: string[];
  selectedClipId: string | null;
  selectedClipIds: string[];
  playheadSeconds: number;
  isPlaying: boolean;
  playbackRate: number;

  openProject: (project: ProjectRecord, authMode: AuthMode) => void;
  closeProject: () => void;

  commitChange: (
    label: string,
    updater: (draft: EditorSnapshot) => EditorSnapshot
  ) => void;

  setTitle: (title: string) => void;
  setScript: (label: string, script: ProjectRecord['script']) => void;
  selectItem: (itemId: string | null, additive?: boolean) => void;
  selectClip: (clipId: string | null, additive?: boolean) => void;
  setSelection: (itemIds: string[], clipIds: string[]) => void;
  clearSelection: () => void;
  updateScriptItem: (
    itemId: string,
    updater: (item: ScriptItem) => ScriptItem
  ) => void;
  deleteScriptItem: (itemId: string) => void;
  resetItemTiming: (itemIds: string[]) => void;
  moveScriptItemTiming: (itemId: string, deltaSeconds: number, ripple: boolean) => void;
  trimScriptItem: (itemId: string, edge: 'left' | 'right', deltaSeconds: number) => void;
  addTextMessage: (fromId?: string, text?: string) => string | null;

  addClip: (clip: TimelineClip) => void;
  updateClip: (clipId: string, patch: Partial<Omit<TimelineClip, 'id'>>) => void;
  moveClips: (clipIds: string[], deltaSeconds: number, ripple: boolean) => void;
  trimClip: (clipId: string, edge: 'left' | 'right', deltaSeconds: number) => void;
  deleteClips: (clipIds: string[]) => void;
  splitAtPlayhead: () => { ok: boolean; message: string };
  duplicateSelected: () => number;
  deleteSelected: () => number;

  updateSettings: (label: string, patch: Partial<ProjectSettings>) => void;
  updatePerson: (personId: string, patch: Partial<Omit<ScriptPerson, 'id'>>) => void;
  setVoiceClip: (meta: VoiceClipMeta, startTimeSec: number, label: string) => void;
  removeVoiceClip: (itemId: string) => void;
  realignVoices: () => void;
  updateTrack: (trackId: TrackId, patch: Partial<Omit<TrackState, 'id' | 'label'>>) => void;
  setTimelineOption: <K extends 'zoomPxPerSec' | 'rippleMode' | 'snapEnabled'>(
    key: K,
    value: TimelineData[K]
  ) => void;

  setPreviewZoom: (zoom: PreviewZoom) => void;
  setPlayhead: (seconds: number, durationSeconds?: number) => void;
  setPlaying: (playing: boolean) => void;
  togglePlay: (durationSeconds: number) => void;
  setPlaybackRate: (rate: number) => void;
  stepFrames: (deltaFrames: number, durationSeconds: number) => void;

  undo: () => void;
  redo: () => void;
  jumpToHistory: (index: number) => void;

  saveNow: (force?: boolean) => Promise<void>;
  resolveConflictUseRemote: () => void;
  resolveConflictOverwrite: () => Promise<void>;
  setOfflineState: (offline: boolean) => void;
}

let saveTimer: number | null = null;

function takeSnapshot(project: ProjectRecord): EditorSnapshot {
  return structuredClone({
    title: project.title,
    script: project.script,
    settings: project.settings,
    timeline: project.timeline,
  });
}

function clearSaveTimer(): void {
  if (saveTimer !== null) {
    window.clearTimeout(saveTimer);
    saveTimer = null;
  }
}

export const useEditorStore = create<EditorState>((set, get) => {
  const scheduleSave = () => {
    clearSaveTimer();
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      set({ saveStatus: 'offline' });
      return;
    }
    set({ saveStatus: 'unsaved', saveError: null });
    saveTimer = window.setTimeout(() => {
      saveTimer = null;
      void get().saveNow(false);
    }, AUTOSAVE_DEBOUNCE_MS);
  };

  return {
    project: null,
    authMode: 'local',
    history: [],
    historyIndex: -1,
    saveStatus: 'saved',
    saveError: null,
    conflictProject: null,
    previewZoom: 'fit',
    selectedItemId: null,
    selectedItemIds: [],
    selectedClipId: null,
    selectedClipIds: [],
    playheadSeconds: 0,
    isPlaying: false,
    playbackRate: 1,

    openProject: (project, authMode) => {
      clearSaveTimer();
      set({
        project: structuredClone(project),
        authMode,
        history: [],
        historyIndex: -1,
        saveStatus: navigator.onLine ? 'saved' : 'offline',
        saveError: null,
        conflictProject: null,
        previewZoom: 'fit',
        selectedItemId: null,
        selectedItemIds: [],
        selectedClipId: null,
        selectedClipIds: [],
        playheadSeconds: project.timeline.playheadSeconds || 0,
        isPlaying: false,
        playbackRate: 1,
      });
    },

    closeProject: () => {
      clearSaveTimer();
      set({
        project: null,
        history: [],
        historyIndex: -1,
        saveStatus: 'saved',
        saveError: null,
        conflictProject: null,
        selectedItemId: null,
        selectedItemIds: [],
        selectedClipId: null,
        selectedClipIds: [],
        playheadSeconds: 0,
        isPlaying: false,
        playbackRate: 1,
      });
    },

    commitChange: (label, updater) => {
      const state = get();
      if (!state.project) return;

      const before = takeSnapshot(state.project);
      let after = updater(takeSnapshot(state.project));

      const timingAffectingChange =
        JSON.stringify(before.script) !== JSON.stringify(after.script) ||
        JSON.stringify(before.timeline.voiceClips) !== JSON.stringify(after.timeline.voiceClips) ||
        before.settings.voiceGapSec !== after.settings.voiceGapSec ||
        before.settings.sendSfxVolume !== after.settings.sendSfxVolume ||
        before.settings.receiveSfxVolume !== after.settings.receiveSfxVolume ||
        before.timeline.tracks.sfx.muted !== after.timeline.tracks.sfx.muted ||
        before.timeline.tracks.sfx.solo !== after.timeline.tracks.sfx.solo ||
        Object.values(before.timeline.tracks).some((t) => t.solo) !==
          Object.values(after.timeline.tracks).some((t) => t.solo);

      if (timingAffectingChange && Object.keys(after.timeline.voiceClips).length > 0) {
        after = {
          ...after,
          timeline: realignVoiceClips(after.script, after.settings, after.timeline),
        };
      }

      if (JSON.stringify(before) === JSON.stringify(after)) {
        return;
      }

      const entry: HistoryEntry = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        label,
        timestamp: Date.now(),
        before,
        after,
      };

      const truncated = state.history.slice(0, state.historyIndex + 1);
      const nextHistory = [...truncated, entry].slice(-MAX_UNDO_HISTORY);

      set({
        project: {
          ...state.project,
          title: after.title,
          script: after.script,
          settings: after.settings,
          timeline: after.timeline,
        },
        history: nextHistory,
        historyIndex: nextHistory.length - 1,
      });

      scheduleSave();
    },

    setTitle: (title) => {
      const trimmed = title.trim() || 'Untitled project';
      get().commitChange(`Rename to "${trimmed}"`, (snap) => ({
        ...snap,
        title: trimmed,
      }));
    },

    setScript: (label, script) => {
      get().commitChange(label, (snap) => ({
        ...snap,
        script: structuredClone(script),
      }));
    },

    selectItem: (itemId, additive = false) => {
      if (itemId === null) {
        set({ selectedItemId: null, selectedItemIds: [] });
        return;
      }
      if (!additive) {
        set({
          selectedItemId: itemId,
          selectedItemIds: [itemId],
          selectedClipId: null,
          selectedClipIds: [],
        });
        return;
      }
      set((s) => {
        const exists = s.selectedItemIds.includes(itemId);
        const next = exists
          ? s.selectedItemIds.filter((id) => id !== itemId)
          : [...s.selectedItemIds, itemId];
        return {
          selectedItemIds: next,
          selectedItemId: next.length > 0 ? next[next.length - 1] : null,
          selectedClipId: null,
          selectedClipIds: [],
        };
      });
    },

    selectClip: (clipId, additive = false) => {
      if (clipId === null) {
        set({ selectedClipId: null, selectedClipIds: [] });
        return;
      }
      if (!additive) {
        set({
          selectedClipId: clipId,
          selectedClipIds: [clipId],
          selectedItemId: null,
          selectedItemIds: [],
        });
        return;
      }
      set((s) => {
        const exists = s.selectedClipIds.includes(clipId);
        const next = exists
          ? s.selectedClipIds.filter((id) => id !== clipId)
          : [...s.selectedClipIds, clipId];
        return {
          selectedClipIds: next,
          selectedClipId: next.length > 0 ? next[next.length - 1] : null,
          selectedItemId: null,
          selectedItemIds: [],
        };
      });
    },

    setSelection: (itemIds, clipIds) => {
      const uniqueItems = Array.from(new Set(itemIds));
      const uniqueClips = Array.from(new Set(clipIds));
      set({
        selectedItemIds: uniqueItems,
        selectedItemId: uniqueItems.length > 0 ? uniqueItems[uniqueItems.length - 1] : null,
        selectedClipIds: uniqueClips,
        selectedClipId: uniqueClips.length > 0 ? uniqueClips[uniqueClips.length - 1] : null,
      });
    },

    clearSelection: () =>
      set({
        selectedItemId: null,
        selectedItemIds: [],
        selectedClipId: null,
        selectedClipIds: [],
      }),

    updateScriptItem: (itemId, updater) => {
      get().commitChange('Edit script item', (snap) => ({
        ...snap,
        script: {
          ...snap.script,
          timeline: snap.script.timeline.map((item) =>
            item.id === itemId ? updater(item) : item
          ),
        },
      }));
    },

    deleteScriptItem: (itemId) => {
      const state = get();
      if (!state.project) return;
      get().commitChange('Delete script item', (snap) => ({
        ...snap,
        script: {
          ...snap.script,
          timeline: snap.script.timeline.filter((item) => item.id !== itemId),
        },
      }));
      set((s) => {
        const next = s.selectedItemIds.filter((id) => id !== itemId);
        return {
          selectedItemIds: next,
          selectedItemId: s.selectedItemId === itemId ? (next[next.length - 1] ?? null) : s.selectedItemId,
        };
      });
    },

    resetItemTiming: (itemIds) => {
      const setIds = new Set(itemIds);
      if (setIds.size === 0) return;
      get().commitChange('Reset item timing', (snap) => ({
        ...snap,
        script: {
          ...snap.script,
          timeline: snap.script.timeline.map((item) => {
            if (!setIds.has(item.id)) return item;
            const copy = { ...item };
            delete copy.delay;
            delete copy.hold;
            if (copy.kind === 'text' || copy.kind === 'image') {
              delete copy.typing;
            }
            return copy as ScriptItem;
          }),
        },
      }));
    },

    moveScriptItemTiming: (itemId, deltaSeconds, ripple) => {
      if (Math.abs(deltaSeconds) < 0.005) return;
      const state = get();
      if (!state.project) return;

      get().commitChange(
        ripple ? 'Ripple move message' : 'Move message timing',
        (snap) => {
          const list = snap.script.timeline.map((item) => ({ ...item }));
          const idx = list.findIndex((i) => i.id === itemId);
          if (idx < 0) return snap;

          const target = list[idx];
          if (target.kind === 'wait') return snap;

          const prevDelay = target.delay ?? 0;
          const nextDelay = Math.max(0, Math.min(60, Math.round((prevDelay + deltaSeconds) * 100) / 100));
          const appliedDelta = nextDelay - prevDelay;
          if (Math.abs(appliedDelta) < 0.005) return snap;

          target.delay = nextDelay > 0 ? nextDelay : undefined;

          // Non-ripple mode compensates the next item's delay so downstream items hold their timestamps
          if (!ripple && idx + 1 < list.length) {
            const nextItem = list[idx + 1];
            if (nextItem.kind !== 'wait') {
              const comp = Math.max(0, Math.min(60, Math.round(((nextItem.delay ?? 0) - appliedDelta) * 100) / 100));
              nextItem.delay = comp > 0 ? comp : undefined;
            }
          }

          return {
            ...snap,
            script: {
              ...snap.script,
              timeline: list as ScriptItem[],
            },
          };
        }
      );
    },

    trimScriptItem: (itemId, edge, deltaSeconds) => {
      if (Math.abs(deltaSeconds) < 0.005) return;
      const state = get();
      if (!state.project) return;
      const compiled = compileTimeline(
        state.project.script,
        getCompileOptionsForProject(state.project.settings, state.project.timeline)
      );
      const ev = compiled.byItemId[itemId];
      if (!ev) return;

      get().commitChange(
        edge === 'left' ? 'Trim typing duration' : 'Trim message hold',
        (snap) => ({
          ...snap,
          script: {
            ...snap.script,
            timeline: snap.script.timeline.map((item) => {
              if (item.id !== itemId) return item;
              if (item.kind === 'wait') {
                const dur = Math.max(0.1, Math.min(60, Math.round((item.wait + (edge === 'right' ? deltaSeconds : -deltaSeconds)) * 100) / 100));
                return { ...item, wait: dur };
              }
              if (item.kind === 'text' || item.kind === 'image') {
                if (edge === 'left') {
                  const baseTyping = ev.typingDuration;
                  const nextTyping = Math.max(0, Math.min(30, Math.round((baseTyping - deltaSeconds) * 100) / 100));
                  return { ...item, typing: nextTyping };
                }
                const baseHold = ev.holdDuration;
                const nextHold = Math.max(0.15, Math.min(60, Math.round((baseHold + deltaSeconds) * 100) / 100));
                return { ...item, hold: nextHold };
              }
              return item;
            }),
          },
        })
      );
    },

    addTextMessage: (fromId, text = '') => {
      const state = get();
      if (!state.project) return null;
      const people = state.project.script.people;
      const fallbackSender =
        fromId ?? people.find((p) => !p.isMe)?.id ?? people[0]?.id;
      if (!fallbackSender) return null;
      const id = `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      get().commitChange('Add message', (snap) => ({
        ...snap,
        script: {
          ...snap.script,
          timeline: [
            ...snap.script.timeline,
            { id, kind: 'text', from: fallbackSender, text },
          ],
        },
      }));
      set({ selectedItemId: id, selectedItemIds: [id], selectedClipId: null, selectedClipIds: [] });
      return id;
    },

    addClip: (clip) => {
      get().commitChange(`Add ${clip.trackId} clip`, (snap) => ({
        ...snap,
        timeline: {
          ...snap.timeline,
          clips: [...snap.timeline.clips, clip],
        },
      }));
      set({
        selectedClipId: clip.id,
        selectedClipIds: [clip.id],
        selectedItemId: null,
        selectedItemIds: [],
      });
    },

    updateClip: (clipId, patch) => {
      get().commitChange('Update clip', (snap) => ({
        ...snap,
        timeline: {
          ...snap.timeline,
          clips: snap.timeline.clips.map((c) =>
            c.id === clipId ? { ...c, ...patch } : c
          ),
        },
      }));
    },

    moveClips: (clipIds, deltaSeconds, ripple) => {
      if (clipIds.length === 0 || Math.abs(deltaSeconds) < 0.005) return;
      const idSet = new Set(clipIds);
      get().commitChange(ripple ? 'Ripple move clips' : 'Move clips', (snap) => {
        const selected = snap.timeline.clips.filter((c) => idSet.has(c.id));
        if (selected.length === 0) return snap;

        const minStart = Math.min(...selected.map((c) => c.startTime));
        const clampedDelta = Math.max(-minStart, deltaSeconds);
        if (Math.abs(clampedDelta) < 0.005) return snap;

        const affectedTracks = new Set(selected.map((c) => c.trackId));
        const earliestMovingEnd = Math.min(...selected.map((c) => c.startTime + c.duration));

        return {
          ...snap,
          timeline: {
            ...snap.timeline,
            clips: snap.timeline.clips.map((c) => {
              if (idSet.has(c.id)) {
                return {
                  ...c,
                  startTime: Math.max(0, Math.round((c.startTime + clampedDelta) * 100) / 100),
                };
              }
              if (
                ripple &&
                affectedTracks.has(c.trackId) &&
                c.startTime >= earliestMovingEnd - 0.01
              ) {
                return {
                  ...c,
                  startTime: Math.max(0, Math.round((c.startTime + clampedDelta) * 100) / 100),
                };
              }
              return c;
            }),
          },
        };
      });
    },

    trimClip: (clipId, edge, deltaSeconds) => {
      if (Math.abs(deltaSeconds) < 0.005) return;
      get().commitChange('Trim clip', (snap) => ({
        ...snap,
        timeline: {
          ...snap.timeline,
          clips: snap.timeline.clips.map((c) => {
            if (c.id !== clipId) return c;
            if (edge === 'left') {
              const maxRight = c.duration - 0.1;
              const minLeft = -Math.min(c.startTime, c.sourceOffset);
              const d = Math.max(minLeft, Math.min(maxRight, deltaSeconds));
              return {
                ...c,
                startTime: Math.max(0, Math.round((c.startTime + d) * 100) / 100),
                sourceOffset: Math.max(0, Math.round((c.sourceOffset + d) * 100) / 100),
                duration: Math.max(0.1, Math.round((c.duration - d) * 100) / 100),
              };
            }
            const maxDur = c.loop ? 3600 : Math.max(0.1, c.sourceDuration - c.sourceOffset);
            const nextDur = Math.max(0.1, Math.min(maxDur, Math.round((c.duration + deltaSeconds) * 100) / 100));
            return { ...c, duration: nextDur };
          }),
        },
      }));
    },

    deleteClips: (clipIds) => {
      const idSet = new Set(clipIds);
      if (idSet.size === 0) return;
      get().commitChange(idSet.size > 1 ? 'Delete clips' : 'Delete clip', (snap) => ({
        ...snap,
        timeline: {
          ...snap.timeline,
          clips: snap.timeline.clips.filter((c) => !idSet.has(c.id)),
        },
      }));
      set((s) => {
        const next = s.selectedClipIds.filter((id) => !idSet.has(id));
        return {
          selectedClipIds: next,
          selectedClipId: next.length > 0 ? next[next.length - 1] : null,
        };
      });
    },

    splitAtPlayhead: () => {
      const state = get();
      if (!state.project) return { ok: false, message: 'No project open.' };
      const t = state.playheadSeconds;

      // 1. Split selected timeline clip if playhead falls strictly inside it
      if (state.selectedClipId) {
        const clip = state.project.timeline.clips.find((c) => c.id === state.selectedClipId);
        if (clip && t > clip.startTime + 0.08 && t < clip.startTime + clip.duration - 0.08) {
          const leftDur = Math.round((t - clip.startTime) * 100) / 100;
          const rightDur = Math.round((clip.duration - leftDur) * 100) / 100;
          const rightId = `clip_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
          const rightClip: TimelineClip = {
            ...clip,
            id: rightId,
            startTime: Math.round(t * 100) / 100,
            duration: rightDur,
            sourceOffset: Math.round((clip.sourceOffset + leftDur) * 100) / 100,
            fadeIn: 0,
          };
          get().commitChange('Split clip', (snap) => ({
            ...snap,
            timeline: {
              ...snap.timeline,
              clips: snap.timeline.clips.flatMap((c) =>
                c.id === clip.id
                  ? [{ ...c, duration: leftDur, fadeOut: 0 }, rightClip]
                  : [c]
              ),
            },
          }));
          set({ selectedClipId: rightId, selectedClipIds: [rightId] });
          return { ok: true, message: 'Split clip at playhead' };
        }
      }

      // 2. Split selected text message at word boundary based on playhead position
      if (state.selectedItemId) {
        const item = state.project.script.timeline.find((i) => i.id === state.selectedItemId);
        if (item && item.kind === 'text') {
          const words = item.text.trim().split(/\s+/).filter(Boolean);
          if (words.length >= 2) {
            const compiled = compileTimeline(
              state.project.script,
              getCompileOptionsForProject(state.project.settings, state.project.timeline)
            );
            const ev = compiled.byItemId[item.id];
            const ratio =
              ev && ev.endTime > ev.actionStartTime && t > ev.actionStartTime && t < ev.endTime
                ? (t - ev.actionStartTime) / (ev.endTime - ev.actionStartTime)
                : 0.5;
            const splitIdx = Math.max(1, Math.min(words.length - 1, Math.round(words.length * ratio)));
            const firstText = words.slice(0, splitIdx).join(' ');
            const secondText = words.slice(splitIdx).join(' ');
            const secondId = `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
            get().commitChange('Split message', (snap) => ({
              ...snap,
              script: {
                ...snap.script,
                timeline: snap.script.timeline.flatMap((it) =>
                  it.id === item.id && it.kind === 'text'
                    ? [
                        { ...it, text: firstText, hold: undefined },
                        {
                          id: secondId,
                          kind: 'text' as const,
                          from: it.from,
                          text: secondText,
                          sfx: it.sfx,
                        },
                      ]
                    : [it]
                ),
              },
            }));
            set({ selectedItemId: secondId, selectedItemIds: [secondId] });
            return { ok: true, message: 'Split message into two' };
          }
          return { ok: false, message: 'Message needs at least two words to split.' };
        }
      }

      // 3. Fallback: split any unlocked clip under the playhead
      const under = state.project.timeline.clips.find(
        (c) =>
          !state.project!.timeline.tracks[c.trackId].locked &&
          t > c.startTime + 0.08 &&
          t < c.startTime + c.duration - 0.08
      );
      if (under) {
        const leftDur = Math.round((t - under.startTime) * 100) / 100;
        const rightDur = Math.round((under.duration - leftDur) * 100) / 100;
        const rightId = `clip_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
        const rightClip: TimelineClip = {
          ...under,
          id: rightId,
          startTime: Math.round(t * 100) / 100,
          duration: rightDur,
          sourceOffset: Math.round((under.sourceOffset + leftDur) * 100) / 100,
          fadeIn: 0,
        };
        get().commitChange('Split clip', (snap) => ({
          ...snap,
          timeline: {
            ...snap.timeline,
            clips: snap.timeline.clips.flatMap((c) =>
              c.id === under.id
                ? [{ ...c, duration: leftDur, fadeOut: 0 }, rightClip]
                : [c]
            ),
          },
        }));
        set({ selectedClipId: rightId, selectedClipIds: [rightId] });
        return { ok: true, message: 'Split clip at playhead' };
      }

      return { ok: false, message: 'Place playhead inside a clip or select a message to split.' };
    },

    duplicateSelected: () => {
      const state = get();
      if (!state.project) return 0;

      if (state.selectedClipIds.length > 0 || state.selectedItemIds.length > 0) {
        const clipSet = new Set(state.selectedClipIds);
        const itemSet = new Set(state.selectedItemIds);
        const newClipIds: string[] = [];
        const newItemIds: string[] = [];

        get().commitChange(
          clipSet.size > 0 && itemSet.size > 0
            ? 'Duplicate selection'
            : clipSet.size > 0
            ? 'Duplicate clips'
            : 'Duplicate items',
          (snap) => {
            const dupes: TimelineClip[] = [];
            for (const c of snap.timeline.clips) {
              if (!clipSet.has(c.id)) continue;
              const newId = `clip_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
              newClipIds.push(newId);
              dupes.push({
                ...c,
                id: newId,
                startTime: Math.round((c.startTime + c.duration) * 100) / 100,
              });
            }
            const nextTimeline =
              itemSet.size > 0
                ? snap.script.timeline.flatMap((item) => {
                    if (!itemSet.has(item.id)) return [item];
                    const newId = `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
                    newItemIds.push(newId);
                    return [item, { ...structuredClone(item), id: newId }];
                  })
                : snap.script.timeline;
            return {
              ...snap,
              script: { ...snap.script, timeline: nextTimeline },
              timeline: {
                ...snap.timeline,
                clips: [...snap.timeline.clips, ...dupes],
              },
            };
          }
        );

        set({
          selectedClipIds: newClipIds,
          selectedClipId: newClipIds.length > 0 ? newClipIds[newClipIds.length - 1] : null,
          selectedItemIds: newItemIds,
          selectedItemId: newItemIds.length > 0 ? newItemIds[newItemIds.length - 1] : null,
        });
        return newClipIds.length + newItemIds.length;
      }

      return 0;
    },

    deleteSelected: () => {
      const state = get();
      if (!state.project) return 0;

      const clipSet = new Set(state.selectedClipIds);
      const itemSet = new Set(state.selectedItemIds);
      const total = clipSet.size + itemSet.size;
      if (total === 0) return 0;

      get().commitChange(total > 1 ? 'Delete selection' : 'Delete item', (snap) => ({
        ...snap,
        script:
          itemSet.size > 0
            ? {
                ...snap.script,
                timeline: snap.script.timeline.filter((item) => !itemSet.has(item.id)),
              }
            : snap.script,
        timeline:
          clipSet.size > 0
            ? {
                ...snap.timeline,
                clips: snap.timeline.clips.filter((clip) => !clipSet.has(clip.id)),
              }
            : snap.timeline,
      }));
      set({
        selectedItemId: null,
        selectedItemIds: [],
        selectedClipId: null,
        selectedClipIds: [],
      });
      return total;
    },

    updateSettings: (label, patch) => {
      get().commitChange(label, (snap) => ({
        ...snap,
        settings: { ...snap.settings, ...patch },
      }));
    },

    updatePerson: (personId, patch) => {
      get().commitChange('Update character voice', (snap) => ({
        ...snap,
        script: {
          ...snap.script,
          people: snap.script.people.map((p) =>
            p.id === personId ? { ...p, ...patch } : p
          ),
        },
      }));
    },

    setVoiceClip: (meta, startTimeSec, label) => {
      get().commitChange(label, (snap) => {
        const nextVoices = {
          ...snap.timeline.voiceClips,
          [meta.itemId]: meta,
        };
        const filteredClips = snap.timeline.clips.filter(
          (c) => !(c.trackId === 'voice' && c.linkedItemId === meta.itemId)
        );
        const clip: TimelineClip = {
          id: `clip_v_${meta.itemId}`,
          trackId: 'voice',
          mediaId: meta.mediaId,
          name: label,
          startTime: Math.max(0, Math.round(startTimeSec * 1000) / 1000),
          duration: Math.max(0.1, Math.round(meta.durationSec * 1000) / 1000),
          sourceOffset: 0,
          sourceDuration: Math.max(0.1, Math.round(meta.durationSec * 1000) / 1000),
          volume: 1,
          fadeIn: 0.02,
          fadeOut: 0.04,
          loop: false,
          muted: false,
          linkedItemId: meta.itemId,
        };
        const nextTimeline = realignVoiceClips(snap.script, snap.settings, {
          ...snap.timeline,
          voiceClips: nextVoices,
          clips: [...filteredClips, clip],
        });
        return {
          ...snap,
          timeline: nextTimeline,
        };
      });
    },

    removeVoiceClip: (itemId) => {
      get().commitChange('Remove voice clip', (snap) => {
        const nextVoices = { ...snap.timeline.voiceClips };
        delete nextVoices[itemId];
        return {
          ...snap,
          timeline: realignVoiceClips(snap.script, snap.settings, {
            ...snap.timeline,
            voiceClips: nextVoices,
            clips: snap.timeline.clips.filter(
              (c) => !(c.trackId === 'voice' && c.linkedItemId === itemId)
            ),
          }),
        };
      });
    },

    realignVoices: () => {
      get().commitChange('Align voices to messages', (snap) => ({
        ...snap,
        timeline: realignVoiceClips(snap.script, snap.settings, snap.timeline),
      }));
    },

    updateTrack: (trackId, patch) => {
      const current = get().project?.timeline.tracks[trackId];
      if (!current) return;
      const changedKey = Object.keys(patch)[0] ?? 'state';
      get().commitChange(`${current.label} track: toggle ${changedKey}`, (snap) => ({
        ...snap,
        timeline: {
          ...snap.timeline,
          tracks: {
            ...snap.timeline.tracks,
            [trackId]: {
              ...snap.timeline.tracks[trackId],
              ...patch,
            },
          },
        },
      }));
    },

    setTimelineOption: (key, value) => {
      const labels: Record<'zoomPxPerSec' | 'rippleMode' | 'snapEnabled', string> = {
        zoomPxPerSec: 'Change timeline zoom',
        rippleMode: value ? 'Enable ripple mode' : 'Disable ripple mode',
        snapEnabled: value ? 'Enable snapping' : 'Disable snapping',
      };
      get().commitChange(labels[key], (snap) => ({
        ...snap,
        timeline: {
          ...snap.timeline,
          [key]: value,
        },
      }));
    },

    setPreviewZoom: (zoom) => set({ previewZoom: zoom }),

    setPlayhead: (seconds, durationSeconds) => {
      const max = typeof durationSeconds === 'number' ? Math.max(0, durationSeconds) : Number.POSITIVE_INFINITY;
      const clamped = Math.max(0, Math.min(max, Number.isFinite(seconds) ? seconds : 0));
      set({ playheadSeconds: clamped });
    },

    setPlaying: (playing) => set({ isPlaying: playing }),

    togglePlay: (durationSeconds) => {
      const state = get();
      if (durationSeconds <= 0) return;
      if (state.isPlaying) {
        set({ isPlaying: false });
      } else {
        const restart = state.playheadSeconds >= durationSeconds - 0.02;
        set({
          playheadSeconds: restart ? 0 : state.playheadSeconds,
          isPlaying: true,
          playbackRate: 1,
        });
      }
    },

    setPlaybackRate: (rate) => set({ playbackRate: rate }),

    stepFrames: (deltaFrames, durationSeconds) => {
      const state = get();
      const fps = state.project?.settings.fps ?? 30;
      const next = state.playheadSeconds + deltaFrames / fps;
      set({
        isPlaying: false,
        playheadSeconds: Math.max(0, Math.min(Math.max(0, durationSeconds), next)),
      });
    },

    undo: () => {
      const state = get();
      if (!state.project || state.historyIndex < 0) return;

      const entry = state.history[state.historyIndex];
      const restored = structuredClone(entry.before);

      set({
        project: {
          ...state.project,
          title: restored.title,
          script: restored.script,
          settings: restored.settings,
          timeline: restored.timeline,
        },
        historyIndex: state.historyIndex - 1,
      });

      scheduleSave();
    },

    redo: () => {
      const state = get();
      if (!state.project || state.historyIndex >= state.history.length - 1) return;

      const nextIndex = state.historyIndex + 1;
      const entry = state.history[nextIndex];
      const restored = structuredClone(entry.after);

      set({
        project: {
          ...state.project,
          title: restored.title,
          script: restored.script,
          settings: restored.settings,
          timeline: restored.timeline,
        },
        historyIndex: nextIndex,
      });

      scheduleSave();
    },

    jumpToHistory: (index) => {
      const state = get();
      if (!state.project) return;
      if (index < -1 || index >= state.history.length) return;
      if (index === state.historyIndex) return;

      const snapshot =
        index === -1
          ? structuredClone(state.history[0].before)
          : structuredClone(state.history[index].after);

      set({
        project: {
          ...state.project,
          title: snapshot.title,
          script: snapshot.script,
          settings: snapshot.settings,
          timeline: snapshot.timeline,
        },
        historyIndex: index,
      });

      scheduleSave();
    },

    saveNow: async (force = false) => {
      const state = get();
      if (!state.project) return;

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        set({ saveStatus: 'offline' });
        return;
      }

      clearSaveTimer();
      set({ saveStatus: 'saving', saveError: null });

      const projectSnapshot = state.project;
      const repo = getRepository(state.authMode);

      try {
        const saved = await repo.save(projectSnapshot.user_id, {
          id: projectSnapshot.id,
          title: projectSnapshot.title,
          script: projectSnapshot.script,
          settings: projectSnapshot.settings,
          timeline: projectSnapshot.timeline,
          expectedUpdatedAt: projectSnapshot.updated_at,
          force,
        });

        // Preserve any edits made while the async save request was in flight
        const latestState = get();
        if (!latestState.project || latestState.project.id !== saved.id) return;

        const changedInFlight =
          JSON.stringify(takeSnapshot(latestState.project)) !==
          JSON.stringify(takeSnapshot(projectSnapshot));

        set({
          project: {
            ...latestState.project,
            updated_at: saved.updated_at,
          },
          conflictProject: null,
          saveStatus: changedInFlight ? 'unsaved' : 'saved',
          saveError: null,
        });

        if (changedInFlight) {
          scheduleSave();
        }
      } catch (err) {
        if (err instanceof ProjectConflictError) {
          set({
            saveStatus: 'conflict',
            saveError: err.message,
            conflictProject: err.remoteProject,
          });
          return;
        }
        set({
          saveStatus: 'error',
          saveError: err instanceof Error ? err.message : 'Failed to save project.',
        });
      }
    },

    resolveConflictUseRemote: () => {
      const remote = get().conflictProject;
      if (!remote) return;
      clearSaveTimer();
      set({
        project: structuredClone(remote),
        conflictProject: null,
        history: [],
        historyIndex: -1,
        saveStatus: 'saved',
        saveError: null,
      });
    },

    resolveConflictOverwrite: async () => {
      await get().saveNow(true);
    },

    setOfflineState: (offline) => {
      if (offline) {
        clearSaveTimer();
        set({ saveStatus: 'offline' });
      } else {
        const state = get();
        if (state.saveStatus === 'offline' && state.project) {
          void state.saveNow(false);
        }
      }
    },
  };
});
