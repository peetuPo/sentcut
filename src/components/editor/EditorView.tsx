import { useEffect, useState } from 'react';
import { FilmStrip, FolderSimple, SlidersHorizontal, X } from '@phosphor-icons/react';
import { compileTimeline, getEffectiveDurationSec } from '../../engine/compiler.ts';
import { soundEngine } from '../../lib/audioEngine.ts';
import { getCompileOptionsForProject } from '../../lib/voiceUtils.ts';
import { useAuthStore } from '../../store/authStore.ts';
import { useEditorStore } from '../../store/editorStore.ts';
import { useLayoutStore } from '../../store/layoutStore.ts';
import { Button } from '../ui/Button.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { ResizeHandle } from '../ui/ResizeHandle.tsx';
import { InspectorPanel } from './InspectorPanel.tsx';
import { LeftPanel } from './LeftPanel.tsx';
import { LeftRail } from './LeftRail.tsx';
import { PreviewStage } from './PreviewStage.tsx';
import { TimelinePanel } from './TimelinePanel.tsx';
import { TopBar } from './TopBar.tsx';
import { AccountSettingsView } from '../account/AccountSettingsView.tsx';

interface EditorViewProps {
  onBackToProjects: () => void;
}

const SHORTCUTS = [
  { keys: 'Space', action: 'Play / Pause' },
  { keys: 'J / K / L', action: 'Shuttle reverse / stop / forward' },
  { keys: '← / →', action: 'Step backward / forward 1 frame' },
  { keys: 'S', action: 'Split clip or message at playhead' },
  { keys: 'Ctrl / Cmd + D', action: 'Duplicate selected' },
  { keys: 'Delete / Backspace', action: 'Delete selected' },
  { keys: 'Ctrl / Cmd + Scroll', action: 'Zoom timeline at cursor' },
  { keys: 'Esc', action: 'Clear selection' },
  { keys: 'Ctrl / Cmd + Z', action: 'Undo' },
  { keys: 'Shift + Ctrl / Cmd + Z', action: 'Redo' },
  { keys: 'Ctrl / Cmd + S', action: 'Save now' },
  { keys: 'Ctrl / Cmd + E', action: 'Export MP4' },
  { keys: '?', action: 'Show keyboard shortcuts' },
];

export function EditorView({ onBackToProjects }: EditorViewProps) {
  const user = useAuthStore((s) => s.user);
  const project = useEditorStore((s) => s.project);
  const saveStatus = useEditorStore((s) => s.saveStatus);
  const conflictProject = useEditorStore((s) => s.conflictProject);
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);
  const saveNow = useEditorStore((s) => s.saveNow);
  const togglePlay = useEditorStore((s) => s.togglePlay);
  const setPlaying = useEditorStore((s) => s.setPlaying);
  const setPlaybackRate = useEditorStore((s) => s.setPlaybackRate);
  const stepFrames = useEditorStore((s) => s.stepFrames);
  const splitAtPlayhead = useEditorStore((s) => s.splitAtPlayhead);
  const duplicateSelected = useEditorStore((s) => s.duplicateSelected);
  const deleteSelected = useEditorStore((s) => s.deleteSelected);
  const clearSelection = useEditorStore((s) => s.clearSelection);
  const setOfflineState = useEditorStore((s) => s.setOfflineState);
  const resolveConflictUseRemote = useEditorStore((s) => s.resolveConflictUseRemote);
  const resolveConflictOverwrite = useEditorStore((s) => s.resolveConflictOverwrite);

  const leftPanelWidth = useLayoutStore((s) => s.leftPanelWidth);
  const rightPanelWidth = useLayoutStore((s) => s.rightPanelWidth);
  const timelineHeight = useLayoutStore((s) => s.timelineHeight);
  const leftPanelOpen = useLayoutStore((s) => s.leftPanelOpen);
  const rightPanelOpen = useLayoutStore((s) => s.rightPanelOpen);
  const timelineOpen = useLayoutStore((s) => s.timelineOpen);
  const setLeftPanelWidth = useLayoutStore((s) => s.setLeftPanelWidth);
  const setRightPanelWidth = useLayoutStore((s) => s.setRightPanelWidth);
  const setTimelineHeight = useLayoutStore((s) => s.setTimelineHeight);

  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [conflictOpen, setConflictOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [accountSettingsOpen, setAccountSettingsOpen] = useState(false);
  const [mobilePanel, setMobilePanel] = useState<'tools' | 'inspector' | 'timeline' | null>(null);

  // Automatically surface conflict dialog when detected
  useEffect(() => {
    if (saveStatus === 'conflict' && conflictProject) {
      setConflictOpen(true);
    }
  }, [saveStatus, conflictProject]);

  // Network online / offline awareness
  useEffect(() => {
    const onOffline = () => setOfflineState(true);
    const onOnline = () => setOfflineState(false);
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, [setOfflineState]);

  // Global editor keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (accountSettingsOpen) return;

      const target = event.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      const mod = event.metaKey || event.ctrlKey;

      if (mod && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void saveNow(false);
        return;
      }

      if (mod && event.key.toLowerCase() === 'e' && !isEditable) {
        event.preventDefault();
        setExportOpen((v) => !v);
        return;
      }

      if (mod && event.key.toLowerCase() === 'z' && !isEditable) {
        event.preventDefault();
        if (event.shiftKey) {
          redo();
        } else {
          undo();
        }
        return;
      }

      if (mod && event.key.toLowerCase() === 'y' && !isEditable) {
        event.preventDefault();
        redo();
        return;
      }

      if (mod && event.key.toLowerCase() === 'd' && !isEditable) {
        event.preventDefault();
        duplicateSelected();
        return;
      }

      if (isEditable || mod) return;

      if (shortcutsOpen || conflictOpen || exportOpen) return;

      const current = useEditorStore.getState().project;
      const duration = current
        ? getEffectiveDurationSec(
            compileTimeline(
              current.script,
              getCompileOptionsForProject(current.settings, current.timeline)
            ).durationSeconds,
            current.settings.videoEndSeconds
          )
        : 0;

      if (event.code === 'Space') {
        event.preventDefault();
        soundEngine.resume();
        togglePlay(duration);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        stepFrames(-1, duration);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        stepFrames(1, duration);
      } else if (event.key.toLowerCase() === 's') {
        event.preventDefault();
        splitAtPlayhead();
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        const count = deleteSelected();
        if (count > 0) event.preventDefault();
      } else if (event.key === 'Escape') {
        clearSelection();
      } else if (event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPlaying(false);
        setPlaybackRate(1);
      } else if (event.key.toLowerCase() === 'l') {
        event.preventDefault();
        soundEngine.resume();
        const state = useEditorStore.getState();
        if (!state.isPlaying) {
          setPlaybackRate(1);
          setPlaying(duration > 0);
        } else {
          setPlaybackRate(state.playbackRate >= 2 ? 1 : state.playbackRate === 1 ? 2 : 1);
        }
      } else if (event.key.toLowerCase() === 'j') {
        event.preventDefault();
        setPlaybackRate(-1);
        setPlaying(duration > 0);
      } else if (event.key === '?') {
        event.preventDefault();
        setShortcutsOpen((v) => !v);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    undo,
    redo,
    saveNow,
    togglePlay,
    setPlaying,
    setPlaybackRate,
    stepFrames,
    splitAtPlayhead,
    duplicateSelected,
    deleteSelected,
    clearSelection,
    accountSettingsOpen,
    shortcutsOpen,
    conflictOpen,
    exportOpen,
  ]);

  if (accountSettingsOpen && user) {
    return (
      <AccountSettingsView
        onBack={() => setAccountSettingsOpen(false)}
        backLabel="Back to editor"
      />
    );
  }

  if (!project) return null;

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[#0B0B0C]">
      <TopBar
        onBack={onBackToProjects}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onOpenConflict={() => setConflictOpen(true)}
        exportOpen={exportOpen}
        onExportOpenChange={setExportOpen}
        onOpenAccountSettings={() => setAccountSettingsOpen(true)}
      />

      {/* Main horizontal split: rail | left panel | center stage | right inspector */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="hidden min-h-0 shrink-0 lg:flex">
          <LeftRail />
          <div
            style={{ width: leftPanelOpen ? `${leftPanelWidth}px` : '0px' }}
            className="shrink-0 overflow-hidden"
          >
            <LeftPanel />
          </div>
          {leftPanelOpen && (
            <ResizeHandle
              orientation="vertical"
              ariaLabel="Resize left panel"
              onResize={(delta) => setLeftPanelWidth(leftPanelWidth + delta)}
            />
          )}
        </div>

        <PreviewStage />

        <div className="hidden min-h-0 shrink-0 lg:flex">
          {rightPanelOpen && (
            <>
              <ResizeHandle
                orientation="vertical"
                ariaLabel="Resize inspector panel"
                onResize={(delta) => setRightPanelWidth(rightPanelWidth - delta)}
              />
              <div style={{ width: `${rightPanelWidth}px` }} className="shrink-0 overflow-hidden">
                <InspectorPanel />
              </div>
            </>
          )}
        </div>
      </div>

      {/* Bottom timeline panel */}
      {timelineOpen && (
        <>
          <div className="hidden lg:block">
            <ResizeHandle
              orientation="horizontal"
              ariaLabel="Resize timeline panel"
              onResize={(delta) => setTimelineHeight(timelineHeight - delta)}
            />
          </div>
          <div style={{ height: `${timelineHeight}px` }} className="hidden shrink-0 overflow-hidden lg:block">
            <TimelinePanel />
          </div>
        </>
      )}

      <nav
        aria-label="Editor panels"
        className="grid h-[calc(60px+env(safe-area-inset-bottom))] shrink-0 grid-cols-3 border-t border-[#232327] bg-[#141416] pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        {([
          ['tools', 'Tools', FolderSimple],
          ['inspector', 'Edit', SlidersHorizontal],
          ['timeline', 'Timeline', FilmStrip],
        ] as const).map(([panel, label, Icon]) => (
          <button
            key={panel}
            type="button"
            aria-expanded={mobilePanel === panel}
            onClick={() => setMobilePanel((current) => (current === panel ? null : panel))}
            className={`flex h-full flex-col items-center justify-center gap-1 text-[10px] font-medium transition-colors ${
              mobilePanel === panel ? 'text-white' : 'text-[#8E8E93] hover:text-white'
            }`}
          >
            <Icon size={18} weight={mobilePanel === panel ? 'fill' : 'regular'} />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      {mobilePanel && (
        <div
          className="fixed inset-0 z-[80] flex bg-[#141416] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] lg:hidden"
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-label={`${mobilePanel} panel`}
            className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-[#141416]"
          >
            <header className="flex h-[56px] shrink-0 items-center justify-between border-b border-[#29292E] px-4">
              <h2 className="text-[12px] font-medium capitalize text-[#E7E7E9]">
                {mobilePanel === 'tools'
                  ? 'Project tools'
                  : mobilePanel === 'inspector'
                    ? 'Edit selection'
                    : 'Timeline'}
              </h2>
              <button
                type="button"
                onClick={() => setMobilePanel(null)}
                className="inline-flex h-11 items-center gap-2 rounded-[6px] px-3 text-[12px] font-medium text-[#A2A2A8] transition-colors hover:bg-[#252529] hover:text-white"
              >
                Done
                <X size={15} />
              </button>
            </header>
            <div className="flex min-h-0 flex-1 overflow-hidden">
              {mobilePanel === 'tools' ? (
                <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                  <LeftRail compact />
                  <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
                    <LeftPanel />
                  </div>
                </div>
              ) : mobilePanel === 'inspector' ? (
                <div className="min-w-0 flex-1 overflow-hidden">
                  <InspectorPanel />
                </div>
              ) : (
                <div className="min-w-0 flex-1 overflow-hidden">
                  <TimelinePanel />
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {/* Keyboard shortcuts dialog */}
      <Dialog
        open={shortcutsOpen}
        title="Keyboard shortcuts"
        onClose={() => setShortcutsOpen(false)}
        widthClass="max-w-[380px]"
      >
        <div className="flex flex-col gap-1">
          {SHORTCUTS.map((item) => (
            <div
              key={item.action}
              className="flex h-[32px] items-center justify-between border-b border-[#232327] last:border-b-0"
            >
              <span className="text-[12px] text-[#F2F2F3]">{item.action}</span>
              <span className="rounded-[4px] bg-[#1C1C1F] px-2 py-0.5 tabular-nums text-[11px] text-[#8E8E93]">
                {item.keys}
              </span>
            </div>
          ))}
        </div>
      </Dialog>

      {/* Multi-tab save conflict dialog */}
      <Dialog
        open={conflictOpen && Boolean(conflictProject)}
        title="Project updated elsewhere"
        onClose={() => setConflictOpen(false)}
      >
        <p className="text-[12px] leading-relaxed text-[#8E8E93]">
          A newer version of <span className="text-[#F2F2F3]">{project.title}</span> was saved in
          another tab or window. Choose whether to load that version or overwrite it with your
          current changes.
        </p>
        <div className="mt-4 flex items-center justify-end gap-2">
          <Button
            variant="secondary"
            onClick={() => {
              resolveConflictUseRemote();
              setConflictOpen(false);
            }}
          >
            Load latest
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              void resolveConflictOverwrite().then(() => setConflictOpen(false));
            }}
          >
            Keep my changes
          </Button>
        </div>
      </Dialog>

    </div>
  );
}
