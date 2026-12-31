import { useEffect, useRef, useState } from 'react';
import {
  ArrowArcLeft,
  ArrowArcRight,
  CaretLeft,
  Check,
  CloudSlash,
  Keyboard,
  SpinnerGap,
  UserCircle,
  Warning,
} from '@phosphor-icons/react';
import { useEditorStore } from '../../store/editorStore.ts';
import { IconButton } from '../ui/IconButton.tsx';
import { ExportMenu } from './ExportMenu.tsx';

interface TopBarProps {
  onBack: () => void;
  onOpenShortcuts: () => void;
  onOpenConflict: () => void;
  exportOpen: boolean;
  onExportOpenChange: (open: boolean) => void;
  onOpenAccountSettings: () => void;
}

export function TopBar({
  onBack,
  onOpenShortcuts,
  onOpenConflict,
  exportOpen,
  onExportOpenChange,
  onOpenAccountSettings,
}: TopBarProps) {
  const project = useEditorStore((s) => s.project);
  const historyLength = useEditorStore((s) => s.history.length);
  const historyIndex = useEditorStore((s) => s.historyIndex);
  const saveStatus = useEditorStore((s) => s.saveStatus);
  const saveError = useEditorStore((s) => s.saveError);
  const setTitle = useEditorStore((s) => s.setTitle);
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);
  const saveNow = useEditorStore((s) => s.saveNow);

  const [editingTitle, setEditingTitle] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editingTitle && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editingTitle]);

  if (!project) return null;

  const canUndo = historyIndex >= 0;
  const canRedo = historyIndex < historyLength - 1;

  const startEdit = () => {
    setDraftTitle(project.title);
    setEditingTitle(true);
  };

  const commitTitle = () => {
    setEditingTitle(false);
    const trimmed = draftTitle.trim() || 'Untitled project';
    if (trimmed !== project.title) {
      setTitle(trimmed);
    }
  };

  const renderSaveStatus = () => {
    switch (saveStatus) {
      case 'saving':
        return (
          <span className="flex items-center gap-1.5 text-[11px] text-[#8E8E93]">
            <SpinnerGap size={12} className="animate-spin" />
            Saving
          </span>
        );
      case 'unsaved':
        return (
          <button
            type="button"
            onClick={() => void saveNow(false)}
            className="flex items-center gap-1.5 rounded-[4px] px-1.5 py-0.5 text-[11px] text-[#8E8E93] transition-colors hover:bg-[#252529] hover:text-[#F2F2F3]"
          >
            Unsaved
          </button>
        );
      case 'offline':
        return (
          <span className="flex items-center gap-1.5 text-[11px] text-[#8E8E93]">
            <CloudSlash size={13} />
            Offline
          </span>
        );
      case 'conflict':
        return (
          <button
            type="button"
            onClick={onOpenConflict}
            className="flex items-center gap-1.5 rounded-[4px] bg-[rgba(200,75,75,0.14)] px-2 py-0.5 text-[11px] font-medium text-[#E88A8A] transition-colors hover:bg-[rgba(200,75,75,0.22)]"
          >
            <Warning size={13} />
            Conflict
          </button>
        );
      case 'error':
        return (
          <button
            type="button"
            onClick={() => void saveNow(false)}
            title={saveError ?? 'Save failed'}
            className="flex items-center gap-1.5 rounded-[4px] bg-[rgba(200,75,75,0.14)] px-2 py-0.5 text-[11px] font-medium text-[#E88A8A] transition-colors hover:bg-[rgba(200,75,75,0.22)]"
          >
            <Warning size={13} />
            Retry save
          </button>
        );
      case 'saved':
      default:
        return (
          <span className="flex items-center gap-1 text-[11px] text-[#8E8E93]">
            <Check size={12} />
            Saved
          </span>
        );
    }
  };

  return (
    <header className="flex h-[56px] shrink-0 items-center justify-between gap-1 border-b border-[#0B0B0C] bg-[#141416] px-1.5 sm:h-[44px] sm:gap-3 sm:px-2.5">
      {/* Left cluster: back + editable title */}
      <div className="flex min-w-0 flex-1 items-center gap-1 sm:gap-2">
        <IconButton
          label="Back to projects"
          className="h-11 w-11 sm:h-7 sm:w-7"
          onClick={onBack}
        >
          <CaretLeft size={14} />
        </IconButton>

        <span className="hidden h-4 w-[1px] shrink-0 bg-[#232327] sm:block" aria-hidden="true" />

        {editingTitle ? (
          <input
            ref={inputRef}
            type="text"
            value={draftTitle}
            onChange={(e) => setDraftTitle(e.target.value)}
            onBlur={commitTitle}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitTitle();
              else if (e.key === 'Escape') setEditingTitle(false);
            }}
            aria-label="Project title"
            className="h-[36px] min-w-0 w-full rounded-[6px] bg-[#1C1C1F] px-2 text-[12px] font-medium text-[#F2F2F3] ring-1 ring-[#3A3A41] focus:outline-none sm:h-[26px] sm:max-w-[260px]"
          />
        ) : (
          <button
            type="button"
            onClick={startEdit}
            title="Click to rename project"
            className="min-w-0 flex-1 truncate rounded-[6px] px-1.5 py-1 text-[12px] font-medium text-[#F2F2F3] transition-colors duration-[120ms] hover:bg-[#1C1C1F] sm:max-w-[280px] sm:flex-none sm:px-2 sm:text-[13px]"
          >
            {project.title}
          </button>
        )}
      </div>

      {/* Center cluster: undo / redo */}
      <div className="hidden shrink-0 items-center gap-1 md:flex">
        <IconButton label="Undo" shortcut="Ctrl+Z" disabled={!canUndo} onClick={undo}>
          <ArrowArcLeft size={14} />
        </IconButton>
        <IconButton label="Redo" shortcut="Shift+Ctrl+Z" disabled={!canRedo} onClick={redo}>
          <ArrowArcRight size={14} />
        </IconButton>
      </div>

      <div className="flex shrink-0 items-center gap-0.5 md:hidden">
        <IconButton
          label="Undo"
          disabled={!canUndo}
          className="h-11 w-11"
          onClick={undo}
        >
          <ArrowArcLeft size={16} />
        </IconButton>
        <IconButton
          label="Redo"
          disabled={!canRedo}
          className="h-11 w-11"
          onClick={redo}
        >
          <ArrowArcRight size={16} />
        </IconButton>
      </div>

      {/* Right cluster: save status + shortcuts */}
      <div className="flex shrink-0 items-center justify-end gap-1 sm:flex-1 sm:gap-2">
        <div className="hidden items-center sm:flex">{renderSaveStatus()}</div>

        <span className="hidden h-4 w-[1px] shrink-0 bg-[#232327] sm:block" aria-hidden="true" />

        <div className="hidden items-center gap-0.5 sm:flex">
          <IconButton
            label="Keyboard shortcuts"
            shortcut="?"
            onClick={onOpenShortcuts}
          >
            <Keyboard size={14} />
          </IconButton>
        </div>

        <span className="h-4 w-[1px] shrink-0 bg-[#232327]" aria-hidden="true" />

        <IconButton
          label="Account settings"
          className="hidden h-11 w-11 sm:inline-flex sm:h-7 sm:w-7"
          onClick={onOpenAccountSettings}
        >
          <UserCircle size={14} />
        </IconButton>

        <ExportMenu open={exportOpen} onOpenChange={onExportOpenChange} />
      </div>
    </header>
  );
}
