import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Copy,
  MagnifyingGlass,
  PencilSimple,
  Plus,
  Trash,
  UserCircle,
  VideoCamera,
} from '@phosphor-icons/react';
import { APP_NAME, UI_EASE } from '../../config/app.ts';
import { compileTimeline } from '../../engine/compiler.ts';
import { renderFrame } from '../../engine/renderFrame.ts';
import { formatRelativeTime } from '../../lib/format.ts';
import { mediaRepository } from '../../lib/mediaStore.ts';
import { getRepository } from '../../lib/repository.ts';
import { getCompileOptionsForProject } from '../../lib/voiceUtils.ts';
import { useAuthStore } from '../../store/authStore.ts';
import { useToastStore } from '../../store/toastStore.ts';
import type { MediaItem } from '../../types/media.ts';
import type { ProjectRecord } from '../../types/project.ts';
import { Button } from '../ui/Button.tsx';
import { IconButton } from '../ui/IconButton.tsx';
import { AccountSettingsView } from '../account/AccountSettingsView.tsx';

function ProjectThumbnail({
  project,
  backgroundThumbUrl,
  fontsReady,
}: {
  project: ProjectRecord;
  backgroundThumbUrl: string | null;
  fontsReady: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !fontsReady) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const compiled = compileTimeline(
      project.script,
      getCompileOptionsForProject(project.settings, project.timeline)
    );

    const draw = (bgImage: HTMLImageElement | null) => {
      renderFrame(project, Math.max(9999, compiled.durationSeconds + 1), ctx, {
        width: canvas.width,
        height: canvas.height,
        compiled,
        backgroundSource: bgImage,
        showAllSettled: true,
      });
    };

    draw(null);

    if (!backgroundThumbUrl || project.timeline.tracks.background?.hidden) {
      return;
    }

    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (!cancelled) draw(img);
    };
    img.src = backgroundThumbUrl;

    return () => {
      cancelled = true;
    };
  }, [project, backgroundThumbUrl, fontsReady]);

  return (
    <canvas
      ref={canvasRef}
      width={270}
      height={480}
      aria-hidden="true"
      className="aspect-[9/16] h-full w-auto rounded-[6px] ring-1 ring-white/10"
    />
  );
}

interface ProjectsViewProps {
  onOpenProject: (project: ProjectRecord) => void;
}

export function ProjectsView({ onOpenProject }: ProjectsViewProps) {
  const user = useAuthStore((s) => s.user);
  const showToast = useToastStore((s) => s.show);

  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [mediaMap, setMediaMap] = useState<Record<string, MediaItem>>({});
  const [fontsReady, setFontsReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const [accountSettingsOpen, setAccountSettingsOpen] = useState(false);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const renameInputRef = useRef<HTMLInputElement>(null);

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

  const loadProjects = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const repo = getRepository(user.mode);
      const [list, mediaList] = await Promise.all([
        repo.list(user.id),
        mediaRepository.list(user.mode, user.id).catch(() => [] as MediaItem[]),
      ]);
      setProjects(list);
      const nextMap: Record<string, MediaItem> = {};
      for (const item of mediaList) nextMap[item.id] = item;
      setMediaMap(nextMap);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load projects.');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  useEffect(() => {
    if (renamingId && renameInputRef.current) {
      renameInputRef.current.focus();
      renameInputRef.current.select();
    }
  }, [renamingId]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter((p) => p.title.toLowerCase().includes(q));
  }, [projects, query]);

  const handleCreate = async () => {
    if (!user || creating) return;
    setCreating(true);
    try {
      const repo = getRepository(user.mode);
      const created = await repo.create(user.id, 'Untitled project');
      setProjects((prev) => [created, ...prev]);
      onOpenProject(created);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not create project.', {
        tone: 'error',
      });
    } finally {
      setCreating(false);
    }
  };

  const handleDuplicate = async (project: ProjectRecord) => {
    if (!user) return;
    try {
      const repo = getRepository(user.mode);
      const copy = await repo.duplicate(user.id, project.id);
      setProjects((prev) => [copy, ...prev]);
      showToast(`Duplicated "${project.title}"`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not duplicate project.', {
        tone: 'error',
      });
    }
  };

  const handleDelete = async (project: ProjectRecord) => {
    if (!user) return;
    const backup = structuredClone(project);
    setProjects((prev) => prev.filter((p) => p.id !== project.id));

    try {
      const repo = getRepository(user.mode);
      await repo.remove(user.id, project.id);
      showToast(`Deleted "${project.title}"`, {
        action: {
          label: 'Undo',
          onClick: () => {
            void (async () => {
              try {
                const restored = await repo.restore(backup);
                setProjects((prev) =>
                  [restored, ...prev.filter((p) => p.id !== restored.id)].sort(
                    (a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at)
                  )
                );
              } catch (err) {
                showToast(
                  err instanceof Error ? err.message : 'Could not restore project.',
                  { tone: 'error' }
                );
              }
            })();
          },
        },
      });
    } catch (err) {
      setProjects((prev) =>
        [backup, ...prev].sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))
      );
      showToast(err instanceof Error ? err.message : 'Could not delete project.', {
        tone: 'error',
      });
    }
  };

  const startRename = (project: ProjectRecord) => {
    setRenamingId(project.id);
    setRenameDraft(project.title);
  };

  const commitRename = async () => {
    if (!user || !renamingId) return;
    const targetId = renamingId;
    const nextTitle = renameDraft.trim() || 'Untitled project';
    setRenamingId(null);

    const existing = projects.find((p) => p.id === targetId);
    if (!existing || existing.title === nextTitle) return;

    try {
      const repo = getRepository(user.mode);
      const updated = await repo.rename(user.id, targetId, nextTitle);
      setProjects((prev) =>
        prev
          .map((p) => (p.id === targetId ? updated : p))
          .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not rename project.', {
        tone: 'error',
      });
    }
  };

  if (accountSettingsOpen) {
    return (
      <AccountSettingsView
        onBack={() => setAccountSettingsOpen(false)}
        backLabel="Back to projects"
      />
    );
  }

  return (
    <div className="flex h-full w-full flex-col bg-[#0B0B0C]">
      {/* Top bar (44px) */}
      <header className="flex shrink-0 flex-col gap-2 border-b border-[#232327] bg-[#141416] px-3 py-2 sm:h-[44px] sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-4 sm:py-0">
        <div className="flex h-11 min-w-0 items-center justify-between sm:h-full">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            {APP_NAME && (
              <>
                <span className="hidden whitespace-nowrap text-[13px] font-medium text-[#F2F2F3] sm:inline">
                  {APP_NAME}
                </span>
                <span className="hidden h-3.5 w-[1px] bg-[#232327] sm:inline" aria-hidden="true" />
              </>
            )}
            <h1 className="whitespace-nowrap text-[13px] font-medium text-[#F2F2F3]">Projects</h1>
            {user && (
              <span className="hidden whitespace-nowrap text-[11px] text-[#8E8E93] sm:inline">
                {user.mode === 'local' ? 'Local workspace' : user.email}
              </span>
            )}
          </div>
          <div className="sm:hidden">
            <IconButton
              label="Account settings"
              className="h-11 w-11"
              onClick={() => setAccountSettingsOpen(true)}
            >
              <UserCircle size={17} />
            </IconButton>
          </div>
        </div>

        <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto sm:shrink-0">
          <div className="relative flex min-w-0 flex-1 items-center sm:flex-none">
            <MagnifyingGlass
              size={13}
              className="pointer-events-none absolute left-2.5 text-[#8E8E93]"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search projects"
              aria-label="Search projects"
              className="h-10 w-full rounded-[6px] bg-[#1C1C1F] pl-8 pr-2.5 text-[12px] text-[#F2F2F3] placeholder-[#77777E] transition-colors focus:bg-[#222226] focus:outline-none sm:h-[28px] sm:w-[180px] md:w-[220px]"
            />
          </div>

          {(loading || projects.length > 0) && (
            <Button
              variant="primary"
              onClick={() => void handleCreate()}
              disabled={creating}
              className="h-11 px-3 sm:hidden"
            >
              <Plus size={15} />
              New
            </Button>
          )}

          <Button
            variant="primary"
            onClick={() => void handleCreate()}
            disabled={creating}
            className="hidden sm:inline-flex"
          >
            <Plus size={13} />
            New project
          </Button>

          <span className="hidden sm:inline-flex">
            <IconButton label="Account settings" onClick={() => setAccountSettingsOpen(true)}>
              <UserCircle size={15} />
            </IconButton>
          </span>
        </div>
      </header>

      {/* Main grid */}
      <main className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-6">
        <div className="mx-auto flex h-full w-full max-w-[1200px] flex-col">
          {loading ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 md:grid-cols-3 lg:grid-cols-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <div
                  key={i}
                  className="overflow-hidden rounded-[10px] bg-[#141416]"
                >
                  <div className="aspect-[9/12] w-full animate-pulse bg-[#1C1C1F]" />
                  <div className="flex flex-col gap-2 p-3">
                    <div className="h-3.5 w-2/3 animate-pulse rounded bg-[#1C1C1F]" />
                    <div className="h-3 w-1/3 animate-pulse rounded bg-[#1C1C1F]" />
                  </div>
                </div>
              ))}
            </div>
          ) : error ? (
            <div className="flex flex-col items-center justify-center rounded-[10px] bg-[#141416] px-6 py-16 text-center">
              <p className="text-[13px] font-medium text-[#E88A8A]">Could not load projects</p>
              <p className="mt-1 max-w-[360px] text-[12px] text-[#8E8E93]">{error}</p>
              <Button variant="secondary" className="mt-4" onClick={() => void loadProjects()}>
                Retry
              </Button>
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center px-6 py-20 text-center">
              <VideoCamera size={24} className="text-[#55555A]" />
              <p className="mt-3 text-[13px] font-medium text-[#F2F2F3]">
                {query.trim() ? 'No matching projects' : 'No projects yet'}
              </p>
              <p className="mt-1 max-w-[320px] text-[12px] text-[#8E8E93]">
                {query.trim() ? `No matches for "${query.trim()}".` : 'Create a project to get started.'}
              </p>
              {query.trim() ? (
                <Button variant="secondary" className="mt-4" onClick={() => setQuery('')}>
                  Clear search
                </Button>
              ) : (
                <Button
                  variant="primary"
                  className="mt-4"
                  onClick={() => void handleCreate()}
                  disabled={creating}
                >
                  <Plus size={13} />
                  New project
                </Button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 md:grid-cols-3 lg:grid-cols-4">
              {filtered.map((project) => {
                const isRenaming = renamingId === project.id;
                return (
                  <motion.div
                    key={project.id}
                    layout
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.2, ease: UI_EASE }}
                    className="group flex flex-row items-center gap-3 rounded-[10px] bg-[#141416] p-2.5 transition-colors duration-[120ms] hover:bg-[#19191C] sm:flex-col sm:items-stretch sm:gap-0 sm:overflow-hidden sm:p-0"
                  >
                    {/* 9:16 visual canvas preview thumbnail */}
                    <button
                      type="button"
                      onClick={() => onOpenProject(project)}
                      className="relative flex aspect-[9/12] w-[68px] shrink-0 items-center justify-center overflow-hidden bg-[#0F0F11] p-1 text-left transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-white/60 sm:aspect-[9/12] sm:w-full sm:p-3"
                    >
                      <ProjectThumbnail
                        project={project}
                        backgroundThumbUrl={
                          project.settings.backgroundMediaId
                            ? mediaMap[project.settings.backgroundMediaId]?.thumbnail_data_url ?? null
                            : null
                        }
                        fontsReady={fontsReady}
                      />
                    </button>

                    {/* Footer info + actions */}
                    <div className="flex min-w-0 flex-1 flex-col justify-center gap-2 p-1 sm:flex-row sm:items-start sm:justify-between sm:gap-2 sm:p-3">
                      <div className="min-w-0 flex-1">
                        {isRenaming ? (
                          <input
                            ref={renameInputRef}
                            type="text"
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onBlur={() => void commitRename()}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                void commitRename();
                              } else if (e.key === 'Escape') {
                                setRenamingId(null);
                              }
                            }}
                            aria-label="Project title"
                            className="h-[24px] w-full rounded-[4px] bg-[#1C1C1F] px-1.5 text-[12px] font-medium text-[#F2F2F3] ring-1 ring-[#3A3A41] focus:outline-none"
                          />
                        ) : (
                          <button
                            type="button"
                            onClick={() => onOpenProject(project)}
                            className="block w-full truncate text-left text-[12px] font-medium text-[#F2F2F3] hover:text-white"
                          >
                            {project.title}
                          </button>
                        )}
                        <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] tabular-nums text-[#8E8E93] sm:text-[11px]">
                          <span>{formatRelativeTime(project.updated_at)}</span>
                          <span aria-hidden="true">·</span>
                          <span>{project.settings.fps}fps</span>
                          <span aria-hidden="true">·</span>
                          <span>{project.settings.chatTheme === 'dark' ? 'Dark' : 'Light'}</span>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-0.5 opacity-100 transition-opacity duration-[120ms] sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
                        <IconButton
                          label="Rename"
                          tooltipSide="top"
                          className="h-11 w-11 sm:h-7 sm:w-7"
                          onClick={() => startRename(project)}
                        >
                          <PencilSimple size={13} />
                        </IconButton>
                        <IconButton
                          label="Duplicate"
                          tooltipSide="top"
                          className="h-11 w-11 sm:h-7 sm:w-7"
                          onClick={() => void handleDuplicate(project)}
                        >
                          <Copy size={13} />
                        </IconButton>
                        <IconButton
                          label="Delete"
                          tooltipSide="top"
                          destructive
                          className="h-11 w-11 sm:h-7 sm:w-7"
                          onClick={() => void handleDelete(project)}
                        >
                          <Trash size={13} />
                        </IconButton>
                      </div>
                    </div>
                  </motion.div>
                );
              })}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
