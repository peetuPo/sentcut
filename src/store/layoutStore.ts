import { create } from 'zustand';
import { LAYOUT_LIMITS } from '../config/app.ts';
import { clamp } from '../lib/format.ts';
import type { LeftRailTab, PanelSizes } from '../types/project.ts';

interface LayoutState extends PanelSizes {
  activeUserId: string;
  activeLeftTab: LeftRailTab;
  leftPanelOpen: boolean;
  rightPanelOpen: boolean;
  timelineOpen: boolean;
  loadForUser: (userId: string) => void;
  setLeftPanelWidth: (width: number) => void;
  setRightPanelWidth: (width: number) => void;
  setTimelineHeight: (height: number) => void;
  setActiveLeftTab: (tab: LeftRailTab) => void;
  toggleLeftPanel: () => void;
  toggleRightPanel: () => void;
  toggleTimeline: () => void;
  resetSizes: () => void;
}

const STORAGE_PREFIX = 'mvs.layout.v1.';

function persist(userId: string, sizes: PanelSizes): void {
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${userId}`, JSON.stringify(sizes));
  } catch {
    // Ignore storage quota errors for UI preferences
  }
}

function readSizes(userId: string): PanelSizes {
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${userId}`);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PanelSizes>;
      return {
        leftPanelWidth: clamp(
          typeof parsed.leftPanelWidth === 'number'
            ? parsed.leftPanelWidth
            : LAYOUT_LIMITS.leftPanel.default,
          LAYOUT_LIMITS.leftPanel.min,
          LAYOUT_LIMITS.leftPanel.max
        ),
        rightPanelWidth: clamp(
          typeof parsed.rightPanelWidth === 'number'
            ? parsed.rightPanelWidth
            : LAYOUT_LIMITS.rightPanel.default,
          LAYOUT_LIMITS.rightPanel.min,
          LAYOUT_LIMITS.rightPanel.max
        ),
        timelineHeight: clamp(
          typeof parsed.timelineHeight === 'number'
            ? parsed.timelineHeight
            : LAYOUT_LIMITS.timeline.default,
          LAYOUT_LIMITS.timeline.min,
          LAYOUT_LIMITS.timeline.max
        ),
      };
    }
  } catch {
    // Fall back to defaults
  }
  return {
    leftPanelWidth: LAYOUT_LIMITS.leftPanel.default,
    rightPanelWidth: LAYOUT_LIMITS.rightPanel.default,
    timelineHeight: LAYOUT_LIMITS.timeline.default,
  };
}

export const useLayoutStore = create<LayoutState>((set, get) => ({
  activeUserId: 'default',
  leftPanelWidth: LAYOUT_LIMITS.leftPanel.default,
  rightPanelWidth: LAYOUT_LIMITS.rightPanel.default,
  timelineHeight: LAYOUT_LIMITS.timeline.default,
  activeLeftTab: 'script',
  leftPanelOpen: true,
  rightPanelOpen: true,
  timelineOpen: true,

  loadForUser: (userId) => {
    const sizes = readSizes(userId);
    set({ activeUserId: userId, ...sizes });
  },

  setLeftPanelWidth: (width) => {
    const next = clamp(Math.round(width), LAYOUT_LIMITS.leftPanel.min, LAYOUT_LIMITS.leftPanel.max);
    set({ leftPanelWidth: next });
    const state = get();
    persist(state.activeUserId, {
      leftPanelWidth: next,
      rightPanelWidth: state.rightPanelWidth,
      timelineHeight: state.timelineHeight,
    });
  },

  setRightPanelWidth: (width) => {
    const next = clamp(Math.round(width), LAYOUT_LIMITS.rightPanel.min, LAYOUT_LIMITS.rightPanel.max);
    set({ rightPanelWidth: next });
    const state = get();
    persist(state.activeUserId, {
      leftPanelWidth: state.leftPanelWidth,
      rightPanelWidth: next,
      timelineHeight: state.timelineHeight,
    });
  },

  setTimelineHeight: (height) => {
    const next = clamp(Math.round(height), LAYOUT_LIMITS.timeline.min, LAYOUT_LIMITS.timeline.max);
    set({ timelineHeight: next });
    const state = get();
    persist(state.activeUserId, {
      leftPanelWidth: state.leftPanelWidth,
      rightPanelWidth: state.rightPanelWidth,
      timelineHeight: next,
    });
  },

  setActiveLeftTab: (tab) => {
    const current = get();
    if (current.activeLeftTab === tab && current.leftPanelOpen) {
      set({ leftPanelOpen: false });
      return;
    }
    set({ activeLeftTab: tab, leftPanelOpen: true });
  },

  toggleLeftPanel: () => set((s) => ({ leftPanelOpen: !s.leftPanelOpen })),
  toggleRightPanel: () => set((s) => ({ rightPanelOpen: !s.rightPanelOpen })),
  toggleTimeline: () => set((s) => ({ timelineOpen: !s.timelineOpen })),

  resetSizes: () => {
    const defaults: PanelSizes = {
      leftPanelWidth: LAYOUT_LIMITS.leftPanel.default,
      rightPanelWidth: LAYOUT_LIMITS.rightPanel.default,
      timelineHeight: LAYOUT_LIMITS.timeline.default,
    };
    set(defaults);
    persist(get().activeUserId, defaults);
  },
}));
