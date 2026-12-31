import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  FilmStrip,
  Image as ImageIcon,
  MagnifyingGlass,
  MusicNotes,
  PencilSimple,
  Plus,
  Trash,
  UploadSimple,
  Waveform,
} from '@phosphor-icons/react';
import { compileTimeline } from '../../engine/compiler.ts';
import {
  formatBytes,
  formatDurationMs,
  getAcceptForKind,
  mediaRepository,
} from '../../lib/mediaStore.ts';
import { getCompileOptionsForProject } from '../../lib/voiceUtils.ts';
import { useAuthStore } from '../../store/authStore.ts';
import { useEditorStore } from '../../store/editorStore.ts';
import { useMediaStore } from '../../store/mediaStore.ts';
import { useToastStore } from '../../store/toastStore.ts';
import type { MediaItem, MediaKind } from '../../types/media.ts';
import { Button } from '../ui/Button.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { IconButton } from '../ui/IconButton.tsx';
import { Select } from '../ui/Select.tsx';

const MEDIA_TABS: { id: MediaKind; label: string }[] = [
  { id: 'background', label: 'Video' },
  { id: 'music', label: 'Music' },
  { id: 'sfx', label: 'SFX' },
  { id: 'image', label: 'Images' },
  { id: 'voice', label: 'Voices' },
];

type SortMode = 'newest' | 'name' | 'size' | 'duration';

function MediaThumbnail({
  item,
  authMode,
}: {
  item: MediaItem;
  authMode: 'supabase' | 'local';
}) {
  const [hoverUrl, setHoverUrl] = useState<string | null>(null);
  const [hovering, setHovering] = useState(false);

  const handleEnter = () => {
    if (item.kind !== 'background') return;
    setHovering(true);
    if (!hoverUrl) {
      void mediaRepository.resolvePlaybackUrl(authMode, item).then((url) => {
        if (url) setHoverUrl(url);
      });
    }
  };

  const handleLeave = () => setHovering(false);

  return (
    <div
      onMouseEnter={handleEnter}
      onMouseLeave={handleLeave}
      className="relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-[6px] bg-[#0F0F11]"
    >
      {hovering && hoverUrl && item.kind === 'background' ? (
        <video
          src={hoverUrl}
          muted
          loop
          autoPlay
          playsInline
          className="h-full w-full object-cover"
        />
      ) : item.thumbnail_data_url ? (
        <img
          src={item.thumbnail_data_url}
          alt={item.name}
          referrerPolicy="no-referrer"
          className="h-full w-full object-cover"
        />
      ) : item.kind === 'background' ? (
        <FilmStrip size={20} className="text-[#55555A]" />
      ) : item.kind === 'image' ? (
        <ImageIcon size={20} className="text-[#55555A]" />
      ) : item.kind === 'music' ? (
        <MusicNotes size={20} className="text-[#55555A]" />
      ) : (
        <Waveform size={20} className="text-[#55555A]" />
      )}

      {item.duration_ms !== null && (
        <span className="absolute bottom-1 right-1 rounded-[3px] bg-black/75 px-1.5 py-0.5 tabular-nums text-[10px] text-[#F2F2F3]">
          {formatDurationMs(item.duration_ms)}
        </span>
      )}
    </div>
  );
}

export function MediaPanel() {
  const user = useAuthStore((s) => s.user);
  const project = useEditorStore((s) => s.project);
  const playheadSeconds = useEditorStore((s) => s.playheadSeconds);
  const updateSettings = useEditorStore((s) => s.updateSettings);
  const addClip = useEditorStore((s) => s.addClip);
  const deleteClips = useEditorStore((s) => s.deleteClips);
  const showToast = useToastStore((s) => s.show);

  const items = useMediaStore((s) => s.items);
  const loading = useMediaStore((s) => s.loading);
  const error = useMediaStore((s) => s.error);
  const uploadProgress = useMediaStore((s) => s.uploadProgress);
  const loadedForUser = useMediaStore((s) => s.loadedForUser);
  const load = useMediaStore((s) => s.load);
  const uploadFiles = useMediaStore((s) => s.uploadFiles);
  const renameItem = useMediaStore((s) => s.renameItem);
  const deleteItem = useMediaStore((s) => s.deleteItem);

  const [activeKind, setActiveKind] = useState<MediaKind>('background');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SortMode>('newest');
  const [dragOver, setDragOver] = useState(false);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [pendingDelete, setPendingDelete] = useState<MediaItem | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);

  useEffect(() => {
    if (!user) return;
    if (loadedForUser !== user.id) {
      void load(user.mode, user.id);
    }
  }, [user, loadedForUser, load]);

  const totalBytes = useMemo(
    () => items.reduce((acc, item) => acc + item.size_bytes, 0),
    [items]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = items.filter((item) => {
      if (item.kind !== activeKind) return false;
      if (!q) return true;
      return item.name.toLowerCase().includes(q);
    });
    return [...list].sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name);
      if (sort === 'size') return b.size_bytes - a.size_bytes;
      if (sort === 'duration') return (b.duration_ms ?? 0) - (a.duration_ms ?? 0);
      return Date.parse(b.created_at) - Date.parse(a.created_at);
    });
  }, [items, activeKind, search, sort]);

  if (!user || !project) return null;

  const isReferencedByProject = (item: MediaItem): boolean => {
    if (project.settings.backgroundMediaId === item.id) return true;
    if (project.timeline.clips.some((c) => c.mediaId === item.id)) return true;
    const assetRef = `asset:${item.name}`;
    return project.script.timeline.some(
      (line) => line.kind === 'image' && line.image === assetRef
    );
  };

  const handleUpload = async (fileList: FileList | File[]) => {
    const uploaded = await uploadFiles(user.id, activeKind, fileList);
    if (uploaded.length > 0) {
      showToast(`Uploaded ${uploaded.length} file${uploaded.length > 1 ? 's' : ''}`);
    }
  };

  const handleAddToTimeline = (item: MediaItem) => {
    if (item.kind === 'image') return;
    if (project.timeline.tracks[item.kind].locked) {
      showToast('Unlock this track first.', { tone: 'error' });
      return;
    }

    const sourceDur = item.duration_ms ? Math.max(0.5, item.duration_ms / 1000) : 10;
    const compiled = compileTimeline(
      project.script,
      getCompileOptionsForProject(project.settings, project.timeline)
    );

    if (item.kind === 'background') {
      const isBgActive = project.settings.backgroundMediaId === item.id;
      updateSettings(
        isBgActive ? 'Remove background video' : `Set background to ${item.name}`,
        { backgroundMediaId: isBgActive ? null : item.id }
      );
      if (!isBgActive) {
        const existingBg = project.timeline.clips
          .filter((c) => c.trackId === 'background')
          .map((c) => c.id);
        if (existingBg.length > 0) deleteClips(existingBg);
        const clipDur = Math.max(compiled.durationSeconds || sourceDur, Math.min(sourceDur, 180));
        addClip({
          id: `clip_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
          trackId: 'background',
          mediaId: item.id,
          name: item.name,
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
      }
      return;
    }

    const startTime = item.kind === 'music' ? 0 : Math.round(playheadSeconds * 100) / 100;
    const duration =
      item.kind === 'music'
        ? Math.max(sourceDur, compiled.durationSeconds || sourceDur)
        : sourceDur;

    addClip({
      id: `clip_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      trackId: item.kind,
      mediaId: item.id,
      name: item.name,
      startTime,
      duration: Math.round(duration * 100) / 100,
      sourceOffset: 0,
      sourceDuration: Math.round(sourceDur * 100) / 100,
      volume: item.kind === 'music' ? 0.35 : 0.85,
      fadeIn: item.kind === 'music' ? 0.4 : 0,
      fadeOut: item.kind === 'music' ? 0.8 : 0,
      loop: item.kind === 'music',
      muted: false,
    });
    showToast(`Added "${item.name}"`);
  };

  const handleRequestDelete = (item: MediaItem) => {
    if (isReferencedByProject(item)) {
      setPendingDelete(item);
    } else {
      void executeDelete(item);
    }
  };

  const executeDelete = async (item: MediaItem) => {
    try {
      await deleteItem(user.mode, user.id, item);
      if (project.settings.backgroundMediaId === item.id) {
        updateSettings('Clear deleted background video', { backgroundMediaId: null });
      }
      setPendingDelete(null);
      showToast(`Deleted "${item.name}"`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not delete file.', {
        tone: 'error',
      });
    }
  };

  const commitRename = async () => {
    if (!renamingId) return;
    const id = renamingId;
    const nextName = renameDraft.trim();
    setRenamingId(null);
    if (!nextName) return;
    try {
      await renameItem(user.mode, user.id, id, nextName);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not rename file.', {
        tone: 'error',
      });
    }
  };

  const handleFileDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setDragOver(true);
  };

  const handleFileDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleFileDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragOver(false);
  };

  const handleFileDrop = (e: React.DragEvent<HTMLDivElement>) => {
    dragDepthRef.current = 0;
    setDragOver(false);
    if (!e.dataTransfer.files?.length) return;
    e.preventDefault();
    void handleUpload(e.dataTransfer.files);
  };

  return (
    <div
      className="flex h-full min-h-0 flex-col overflow-hidden"
      onDragEnter={handleFileDragEnter}
      onDragOver={handleFileDragOver}
      onDragLeave={handleFileDragLeave}
      onDrop={handleFileDrop}
    >
      {/* Tabs + Search + Upload button */}
      <div className="flex shrink-0 flex-col gap-2 border-b border-[#232327] p-2.5">
        <div className="grid grid-cols-5 gap-0.5 rounded-[6px] bg-[#1C1C1F] p-0.5">
          {MEDIA_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveKind(tab.id)}
              className={`h-[24px] rounded-[4px] text-[10.5px] font-medium transition-colors ${
                activeKind === tab.id
                  ? 'bg-[#2E2E33] text-[#F2F2F3]'
                  : 'text-[#8E8E93] hover:text-[#F2F2F3]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          <div className="relative flex flex-1 items-center">
            <MagnifyingGlass
              size={12}
              className="pointer-events-none absolute left-2 text-[#8E8E93]"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search"
              aria-label="Search media"
              className="h-[26px] w-full rounded-[6px] bg-[#1C1C1F] pl-6 pr-2 text-[11px] text-[#F2F2F3] placeholder-[#55555A] focus:outline-none"
            />
          </div>
          <Select<SortMode>
            value={sort}
            onChange={(val) => setSort(val)}
            ariaLabel="Sort media"
            align="right"
            menuMinWidth={128}
            className="w-[92px] shrink-0"
            triggerClassName="h-[26px] px-2 text-[11px] text-[#C7C7CC]"
            options={[
              { value: 'newest', label: 'Newest' },
              { value: 'name', label: 'Name' },
              { value: 'size', label: 'Size' },
              { value: 'duration', label: 'Duration' },
            ]}
          />
        </div>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={getAcceptForKind(activeKind)}
          className="hidden"
          onChange={(e) => {
            if (e.target.files) void handleUpload(e.target.files);
            e.target.value = '';
          }}
        />
        <Button
          variant="secondary"
          fullWidth
          onClick={() => fileInputRef.current?.click()}
        >
          <UploadSimple size={13} />
          Upload
        </Button>
        <p className="text-[10px] text-[#55555A]">
          New uploads are stored in this browser and won’t sync to other devices.
        </p>

        {uploadProgress && (
          <div className="flex flex-col gap-1 rounded-[6px] bg-[#1C1C1F] px-2.5 py-2">
            <div className="flex items-center justify-between text-[10.5px]">
              <span className="truncate text-[#F2F2F3]">{uploadProgress.fileName}</span>
              <span className="shrink-0 tabular-nums text-[#8E8E93]">
                {uploadProgress.percent}%
              </span>
            </div>
            <span className="text-[10px] text-[#8E8E93]">
              {uploadProgress.percent < 35
                ? 'Preparing media…'
                : uploadProgress.percent < 85
                ? 'Uploading media…'
                : 'Saving to library…'}
            </span>
            <div className="h-1 w-full overflow-hidden rounded-full bg-[#2C2C31]">
              <div
                className="h-full bg-white transition-all duration-150"
                style={{ width: `${uploadProgress.percent}%` }}
              />
            </div>
          </div>
        )}

        {error && (
          <div className="rounded-[6px] bg-[rgba(200,75,75,0.14)] px-2.5 py-1.5 text-[11px] text-[#E88A8A]">
            {error}
          </div>
        )}
      </div>

      {/* Droppable items list */}
      <div
        className={`relative min-h-0 flex-1 overflow-y-auto p-2.5 transition-colors ${
          dragOver ? 'bg-[#19191E] ring-1 ring-inset ring-white/50' : ''
        }`}
      >
        {loading ? (
          <div className="grid grid-cols-2 gap-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="aspect-video animate-pulse rounded-[6px] bg-[#1C1C1F]" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex h-full min-h-[140px] items-center justify-center">
            <p className="text-[11.5px] text-[#55555A]">
              {search.trim() ? 'No matches' : 'No files'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            {filtered.map((item) => {
              const isBgActive = project.settings.backgroundMediaId === item.id;
              const isTimelineKind = item.kind !== 'image';
              return (
                <div
                  key={item.id}
                  draggable={isTimelineKind}
                  onDragStart={(e) => {
                    e.dataTransfer.setData('application/x-mvs-media-id', item.id);
                    e.dataTransfer.setData('application/x-mvs-media-kind', item.kind);
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                  className={`group flex flex-col gap-1.5 rounded-[6px] bg-[#1C1C1F] p-1.5 transition-colors ${
                    isBgActive ? 'ring-1 ring-white' : 'hover:bg-[#222226]'
                  } ${isTimelineKind ? 'cursor-grab active:cursor-grabbing' : ''}`}
                >
                  <MediaThumbnail item={item} authMode={user.mode} />

                  <div className="flex min-w-0 items-center justify-between gap-1 px-0.5">
                    {renamingId === item.id ? (
                      <input
                        autoFocus
                        type="text"
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onBlur={() => void commitRename()}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void commitRename();
                          if (e.key === 'Escape') setRenamingId(null);
                        }}
                        className="h-[20px] w-full rounded bg-[#0F0F11] px-1 text-[11px] text-[#F2F2F3] focus:outline-none"
                      />
                    ) : (
                      <span
                        className="truncate text-[11px] font-medium text-[#F2F2F3]"
                        title={item.name}
                      >
                        {item.name}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between px-0.5">
                    <span className="tabular-nums text-[10px] text-[#8E8E93]">
                      {formatBytes(item.size_bytes)}
                    </span>
                    <div className="flex items-center gap-0.5">
                      {isTimelineKind && (
                        <IconButton
                          label={
                            item.kind === 'background'
                              ? isBgActive
                                ? 'Active background'
                                : 'Use as background'
                              : 'Add to timeline'
                          }
                          active={item.kind === 'background' && isBgActive}
                          onClick={() => handleAddToTimeline(item)}
                          className="h-[20px] w-[20px]"
                        >
                          {item.kind === 'background' ? <Check size={11} /> : <Plus size={11} />}
                        </IconButton>
                      )}
                      <IconButton
                        label="Rename"
                        onClick={() => {
                          setRenamingId(item.id);
                          setRenameDraft(item.name);
                        }}
                        className="h-[20px] w-[20px]"
                      >
                        <PencilSimple size={11} />
                      </IconButton>
                      <IconButton
                        label="Delete"
                        destructive
                        onClick={() => handleRequestDelete(item)}
                        className="h-[20px] w-[20px]"
                      >
                        <Trash size={11} />
                      </IconButton>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Footer storage readout */}
      <div className="flex h-[26px] shrink-0 items-center justify-between border-t border-[#232327] px-3 text-[10.5px] text-[#55555A]">
        <span>Storage</span>
        <span className="tabular-nums text-[#8E8E93]">{formatBytes(totalBytes)}</span>
      </div>

      <Dialog
        open={pendingDelete !== null}
        title="Delete file?"
        onClose={() => setPendingDelete(null)}
      >
        <p className="text-[12px] text-[#8E8E93]">
          <span className="text-[#F2F2F3]">{pendingDelete?.name}</span> is used in this project.
        </p>
        <div className="mt-4 flex items-center justify-end gap-2">
          <Button variant="secondary" onClick={() => setPendingDelete(null)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              if (pendingDelete) void executeDelete(pendingDelete);
            }}
          >
            Delete
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
