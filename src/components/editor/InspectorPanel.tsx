import { ArrowCounterClockwise, Copy, Scissors, Shuffle, Trash, X } from '@phosphor-icons/react';
import { useEditorStore } from '../../store/editorStore.ts';
import { useMediaStore } from '../../store/mediaStore.ts';
import { useToastStore } from '../../store/toastStore.ts';
import type { ReactionType } from '../../types/project.ts';
import { Button } from '../ui/Button.tsx';
import { IconButton } from '../ui/IconButton.tsx';
import { Select } from '../ui/Select.tsx';

function ToggleRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-2">
      <span className="text-[12px] text-[#8E8E93]">{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={onChange}
        className={`relative h-[18px] w-[32px] shrink-0 rounded-full transition-colors duration-[120ms] ${
          checked ? 'bg-[#FFFFFF]' : 'bg-[#2C2C31]'
        }`}
      >
        <span
          className={`absolute top-[2px] h-[14px] w-[14px] rounded-full transition-transform duration-[120ms] ${
            checked ? 'left-[16px] bg-[#0B0B0C]' : 'left-[2px] bg-[#8E8E93]'
          }`}
        />
      </button>
    </label>
  );
}

const REACTIONS: ReactionType[] = [
  'love',
  'like',
  'dislike',
  'laugh',
  'emphasize',
  'question',
];

export function InspectorPanel() {
  const project = useEditorStore((s) => s.project);
  const selectedItemId = useEditorStore((s) => s.selectedItemId);
  const selectedItemIds = useEditorStore((s) => s.selectedItemIds);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const selectedClipIds = useEditorStore((s) => s.selectedClipIds);
  const selectItem = useEditorStore((s) => s.selectItem);
  const selectClip = useEditorStore((s) => s.selectClip);
  const updateScriptItem = useEditorStore((s) => s.updateScriptItem);
  const deleteScriptItem = useEditorStore((s) => s.deleteScriptItem);
  const resetItemTiming = useEditorStore((s) => s.resetItemTiming);
  const updateClip = useEditorStore((s) => s.updateClip);
  const deleteClips = useEditorStore((s) => s.deleteClips);
  const splitAtPlayhead = useEditorStore((s) => s.splitAtPlayhead);
  const duplicateSelected = useEditorStore((s) => s.duplicateSelected);
  const deleteSelected = useEditorStore((s) => s.deleteSelected);
  const clearSelection = useEditorStore((s) => s.clearSelection);
  const updateSettings = useEditorStore((s) => s.updateSettings);
  const mediaItems = useMediaStore((s) => s.items);
  const showToast = useToastStore((s) => s.show);

  if (!project) return null;

  const activeBgMedia = project.settings.backgroundMediaId
    ? mediaItems.find((m) => m.id === project.settings.backgroundMediaId) ?? null
    : null;

  const selectedClip = selectedClipId
    ? project.timeline.clips.find((c) => c.id === selectedClipId) ?? null
    : null;

  const selectedItem = selectedItemId
    ? project.script.timeline.find((i) => i.id === selectedItemId) ?? null
    : null;

  const totalSelected = selectedItemIds.length + selectedClipIds.length;
  if (totalSelected > 1) {
    return (
      <aside className="flex h-full w-full flex-col overflow-hidden bg-[#141416]">
        <div className="flex h-[36px] shrink-0 items-center justify-between border-b border-[#232327] px-3">
          <h2 className="text-[11px] font-medium text-[#8E8E93]">
            {totalSelected} selected
          </h2>
          <IconButton
            label="Clear selection"
            onClick={() => clearSelection()}
            className="h-[22px] w-[22px]"
          >
            <X size={12} />
          </IconButton>
        </div>

        <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-3">
          <div className="flex flex-col gap-1.5 rounded-[6px] bg-[#1C1C1F] p-2.5 text-[11.5px]">
            {selectedItemIds.length > 0 && (
              <div className="flex items-center justify-between">
                <span className="text-[#8E8E93]">Messages</span>
                <span className="tabular-nums text-[#F2F2F3]">{selectedItemIds.length}</span>
              </div>
            )}
            {selectedClipIds.length > 0 && (
              <div className="flex items-center justify-between">
                <span className="text-[#8E8E93]">Clips</span>
                <span className="tabular-nums text-[#F2F2F3]">{selectedClipIds.length}</span>
              </div>
            )}
          </div>

          <div className="mt-auto flex flex-col gap-1.5 border-t border-[#232327] pt-3">
            {selectedItemIds.length > 0 && (
              <Button
                variant="secondary"
                fullWidth
                onClick={() => resetItemTiming(selectedItemIds)}
              >
                <ArrowCounterClockwise size={12} />
                Reset message timing
              </Button>
            )}
            <Button variant="secondary" fullWidth onClick={() => duplicateSelected()}>
              <Copy size={12} />
              Duplicate selected
            </Button>
            <Button variant="destructive" fullWidth onClick={() => deleteSelected()}>
              <Trash size={13} />
              Delete {totalSelected} items
            </Button>
          </div>
        </div>
      </aside>
    );
  }

  if (selectedClip) {
    return (
      <aside className="flex h-full w-full flex-col overflow-hidden bg-[#141416]">
        <div className="flex h-[36px] shrink-0 items-center justify-between border-b border-[#232327] px-3">
          <h2 className="text-[11px] font-medium text-[#8E8E93]">
            {selectedClipIds.length > 1 ? `${selectedClipIds.length} clips` : 'Clip inspector'}
          </h2>
          <div className="flex items-center gap-1">
            <span className="text-[11px] capitalize text-[#55555A]">{selectedClip.trackId}</span>
            <IconButton label="Deselect clip" onClick={() => selectClip(null)} className="h-[22px] w-[22px]">
              <X size={12} />
            </IconButton>
          </div>
        </div>

        <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-3">
          <p className="truncate text-[12px] font-medium text-[#F2F2F3]">{selectedClip.name}</p>

          <div className="grid grid-cols-2 gap-2 text-[11px]">
            <div className="rounded-[6px] bg-[#1C1C1F] px-2 py-1.5">
              <div className="text-[#8E8E93]">Start</div>
              <div className="mt-0.5 tabular-nums text-[#F2F2F3]">
                {selectedClip.startTime.toFixed(2)}s
              </div>
            </div>
            <div className="rounded-[6px] bg-[#1C1C1F] px-2 py-1.5">
              <div className="text-[#8E8E93]">Duration</div>
              <div className="mt-0.5 tabular-nums text-[#F2F2F3]">
                {selectedClip.duration.toFixed(2)}s
              </div>
            </div>
          </div>

          <div className="h-[1px] bg-[#232327]" />

          <ToggleRow
            label="Muted"
            checked={selectedClip.muted}
            onChange={() => updateClip(selectedClip.id, { muted: !selectedClip.muted })}
          />

          <ToggleRow
            label="Loop clip"
            checked={selectedClip.loop}
            onChange={() => updateClip(selectedClip.id, { loop: !selectedClip.loop })}
          />

          <label className="flex flex-col gap-1">
            <div className="flex justify-between text-[11px]">
              <span className="text-[#8E8E93]">Volume</span>
              <span className="tabular-nums text-[#F2F2F3]">
                {Math.round(selectedClip.volume * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={selectedClip.volume}
              onChange={(e) => updateClip(selectedClip.id, { volume: Number(e.target.value) })}
              className="h-1 w-full cursor-pointer appearance-none rounded-full bg-[#2C2C31] accent-white"
            />
          </label>

          <label className="flex items-center justify-between gap-2">
            <span className="text-[12px] text-[#8E8E93]">Fade in (s)</span>
            <input
              type="number"
              min={0}
              max={30}
              step={0.1}
              value={selectedClip.fadeIn}
              onChange={(e) =>
                updateClip(selectedClip.id, {
                  fadeIn: Math.max(0, Math.min(selectedClip.duration, Number(e.target.value) || 0)),
                })
              }
              className="h-[28px] w-[76px] rounded-[6px] bg-[#1C1C1F] px-2 text-right tabular-nums text-[12px] text-[#F2F2F3] focus:outline-none"
            />
          </label>

          <label className="flex items-center justify-between gap-2">
            <span className="text-[12px] text-[#8E8E93]">Fade out (s)</span>
            <input
              type="number"
              min={0}
              max={30}
              step={0.1}
              value={selectedClip.fadeOut}
              onChange={(e) =>
                updateClip(selectedClip.id, {
                  fadeOut: Math.max(0, Math.min(selectedClip.duration, Number(e.target.value) || 0)),
                })
              }
              className="h-[28px] w-[76px] rounded-[6px] bg-[#1C1C1F] px-2 text-right tabular-nums text-[12px] text-[#F2F2F3] focus:outline-none"
            />
          </label>

          {selectedClip.trackId === 'music' && (
            <>
              <div className="h-[1px] bg-[#232327]" />
              <ToggleRow
                label="Lower during voices"
                checked={project.settings.musicDuckingEnabled}
                onChange={() =>
                  updateSettings(
                    project.settings.musicDuckingEnabled
                      ? 'Disable music ducking'
                      : 'Enable music ducking',
                    { musicDuckingEnabled: !project.settings.musicDuckingEnabled }
                  )
                }
              />
              {project.settings.musicDuckingEnabled && (
                <label className="flex flex-col gap-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-[#8E8E93]">Volume during voices</span>
                    <span className="tabular-nums text-[#F2F2F3]">
                      {Math.round(project.settings.musicDuckingLevel * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={project.settings.musicDuckingLevel}
                    onChange={(e) =>
                      updateSettings('Adjust music ducking level', {
                        musicDuckingLevel: Number(e.target.value),
                      })
                    }
                    className="h-1 w-full cursor-pointer appearance-none rounded-full bg-[#2C2C31] accent-white"
                  />
                </label>
              )}
            </>
          )}

          <div className="mt-auto flex flex-col gap-1.5 border-t border-[#232327] pt-3">
            <div className="grid grid-cols-2 gap-1.5">
              <Button
                variant="secondary"
                onClick={() => {
                  const res = splitAtPlayhead();
                  if (!res.ok) showToast(res.message, { tone: 'error' });
                }}
              >
                <Scissors size={12} />
                Split
              </Button>
              <Button variant="secondary" onClick={() => duplicateSelected()}>
                <Copy size={12} />
                Duplicate
              </Button>
            </div>
            <Button
              variant="destructive"
              fullWidth
              onClick={() => deleteClips(selectedClipIds.length > 0 ? selectedClipIds : [selectedClip.id])}
            >
              <Trash size={13} />
              Delete {selectedClipIds.length > 1 ? 'clips' : 'clip'}
            </Button>
          </div>
        </div>
      </aside>
    );
  }

  if (selectedItem) {
    return (
      <aside className="flex h-full w-full flex-col overflow-hidden bg-[#141416]">
        <div className="flex h-[36px] shrink-0 items-center justify-between border-b border-[#232327] px-3">
          <h2 className="text-[11px] font-medium text-[#8E8E93]">Inspector</h2>
          <div className="flex items-center gap-1">
            <span className="text-[11px] capitalize text-[#55555A]">{selectedItem.kind}</span>
            <IconButton label="Deselect item" onClick={() => selectItem(null)} className="h-[22px] w-[22px]">
              <X size={12} />
            </IconButton>
          </div>
        </div>

        <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-3">
          {selectedItem.kind === 'text' && (
            <>
              <div className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium text-[#8E8E93]">Sender</span>
                <Select
                  value={selectedItem.from}
                  onChange={(val) =>
                    updateScriptItem(selectedItem.id, (curr) =>
                      curr.kind === 'text' ? { ...curr, from: val } : curr
                    )
                  }
                  ariaLabel="Message sender"
                  options={project.script.people.map((person) => ({
                    value: person.id,
                    label: `${person.name}${person.isMe ? ' (Me)' : ''}`,
                  }))}
                />
              </div>

              <label className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium text-[#8E8E93]">Text</span>
                <textarea
                  rows={4}
                  value={selectedItem.text}
                  onChange={(e) =>
                    updateScriptItem(selectedItem.id, (curr) =>
                      curr.kind === 'text' ? { ...curr, text: e.target.value } : curr
                    )
                  }
                  className="w-full resize-none rounded-[6px] bg-[#1C1C1F] p-2 text-[12px] text-[#F2F2F3] ring-1 ring-transparent focus:ring-[#3A3A41] focus:outline-none"
                />
              </label>

              <div className="h-[1px] bg-[#232327]" />

              <label className="flex items-center justify-between gap-2">
                <span className="text-[12px] text-[#8E8E93]">Typing duration (s)</span>
                <input
                  type="number"
                  min={0}
                  max={30}
                  step={0.1}
                  placeholder="Auto"
                  value={selectedItem.typing ?? ''}
                  onChange={(e) => {
                    const val = e.target.value === '' ? undefined : Math.max(0, Math.min(30, Number(e.target.value)));
                    updateScriptItem(selectedItem.id, (curr) =>
                      curr.kind === 'text' ? { ...curr, typing: val } : curr
                    );
                  }}
                  className="h-[28px] w-[80px] rounded-[6px] bg-[#1C1C1F] px-2 text-right tabular-nums text-[12px] text-[#F2F2F3] placeholder-[#55555A] focus:outline-none"
                />
              </label>

              <label className="flex items-center justify-between gap-2">
                <span className="text-[12px] text-[#8E8E93]">Extra delay (s)</span>
                <input
                  type="number"
                  min={0}
                  max={60}
                  step={0.1}
                  placeholder="0"
                  value={selectedItem.delay ?? ''}
                  onChange={(e) => {
                    const val = e.target.value === '' ? undefined : Math.max(0, Math.min(60, Number(e.target.value)));
                    updateScriptItem(selectedItem.id, (curr) => ({ ...curr, delay: val }));
                  }}
                  className="h-[28px] w-[80px] rounded-[6px] bg-[#1C1C1F] px-2 text-right tabular-nums text-[12px] text-[#F2F2F3] placeholder-[#55555A] focus:outline-none"
                />
              </label>

              <label className="flex items-center justify-between gap-2">
                <span className="text-[12px] text-[#8E8E93]">Hold duration (s)</span>
                <input
                  type="number"
                  min={0.1}
                  max={60}
                  step={0.1}
                  placeholder="Auto"
                  value={selectedItem.hold ?? ''}
                  onChange={(e) => {
                    const val =
                      e.target.value === ''
                        ? undefined
                        : Math.max(0.1, Math.min(60, Number(e.target.value)));
                    updateScriptItem(selectedItem.id, (curr) => ({ ...curr, hold: val }));
                  }}
                  className="h-[28px] w-[80px] rounded-[6px] bg-[#1C1C1F] px-2 text-right tabular-nums text-[12px] text-[#F2F2F3] placeholder-[#55555A] focus:outline-none"
                />
              </label>

              <ToggleRow
                label="Message sound effect"
                checked={selectedItem.sfx !== false}
                onChange={() =>
                  updateScriptItem(selectedItem.id, (curr) =>
                    curr.kind === 'text' ? { ...curr, sfx: !curr.sfx } : curr
                  )
                }
              />

              <ToggleRow
                label="Skip voice generation"
                checked={Boolean(selectedItem.skipVoice)}
                onChange={() =>
                  updateScriptItem(selectedItem.id, (curr) => ({
                    ...curr,
                    skipVoice: !curr.skipVoice,
                  }))
                }
              />
            </>
          )}

          {selectedItem.kind === 'wait' && (
            <label className="flex items-center justify-between gap-2">
              <span className="text-[12px] text-[#8E8E93]">Pause duration (s)</span>
              <input
                type="number"
                min={0}
                max={60}
                step={0.1}
                value={selectedItem.wait}
                onChange={(e) => {
                  const val = Math.max(0, Math.min(60, Number(e.target.value) || 0));
                  updateScriptItem(selectedItem.id, (curr) =>
                    curr.kind === 'wait' ? { ...curr, wait: val } : curr
                  );
                }}
                className="h-[28px] w-[88px] rounded-[6px] bg-[#1C1C1F] px-2 text-right tabular-nums text-[12px] text-[#F2F2F3] focus:outline-none"
              />
            </label>
          )}

          {selectedItem.kind === 'system' && (
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px] font-medium text-[#8E8E93]">System label</span>
              <input
                type="text"
                value={selectedItem.system}
                onChange={(e) =>
                  updateScriptItem(selectedItem.id, (curr) =>
                    curr.kind === 'system' ? { ...curr, system: e.target.value } : curr
                  )
                }
                className="h-[28px] rounded-[6px] bg-[#1C1C1F] px-2 text-[12px] text-[#F2F2F3] focus:outline-none"
              />
            </label>
          )}

          {selectedItem.kind === 'react' && (
            <>
              <div className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium text-[#8E8E93]">Tapback</span>
                <Select<ReactionType>
                  value={selectedItem.react}
                  onChange={(val) =>
                    updateScriptItem(selectedItem.id, (curr) =>
                      curr.kind === 'react' ? { ...curr, react: val } : curr
                    )
                  }
                  ariaLabel="Tapback reaction"
                  options={REACTIONS.map((r) => ({
                    value: r,
                    label: r.charAt(0).toUpperCase() + r.slice(1),
                  }))}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <span className="text-[11px] font-medium text-[#8E8E93]">By</span>
                <Select
                  value={selectedItem.by}
                  onChange={(val) =>
                    updateScriptItem(selectedItem.id, (curr) =>
                      curr.kind === 'react' ? { ...curr, by: val } : curr
                    )
                  }
                  ariaLabel="Reaction author"
                  options={project.script.people.map((person) => ({
                    value: person.id,
                    label: person.name,
                  }))}
                />
              </div>
            </>
          )}

          {selectedItem.kind === 'image' && (
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px] font-medium text-[#8E8E93]">Asset reference</span>
              <input
                type="text"
                value={selectedItem.image}
                onChange={(e) =>
                  updateScriptItem(selectedItem.id, (curr) =>
                    curr.kind === 'image' ? { ...curr, image: e.target.value } : curr
                  )
                }
                className="h-[28px] rounded-[6px] bg-[#1C1C1F] px-2 text-[12px] text-[#F2F2F3] focus:outline-none"
              />
            </label>
          )}

          {selectedItem.kind === 'read' && (
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px] font-medium text-[#8E8E93]">Label</span>
              <input
                type="text"
                value={selectedItem.label ?? (selectedItem.read ? 'Read' : 'Delivered')}
                onChange={(e) =>
                  updateScriptItem(selectedItem.id, (curr) =>
                    curr.kind === 'read' ? { ...curr, label: e.target.value } : curr
                  )
                }
                className="h-[28px] rounded-[6px] bg-[#1C1C1F] px-2 text-[12px] text-[#F2F2F3] focus:outline-none"
              />
            </label>
          )}

          <div className="mt-auto flex flex-col gap-1.5 border-t border-[#232327] pt-3">
            {(selectedItem.delay !== undefined ||
              selectedItem.hold !== undefined ||
              ((selectedItem.kind === 'text' || selectedItem.kind === 'image') &&
                selectedItem.typing !== undefined)) && (
              <Button
                variant="secondary"
                fullWidth
                onClick={() => resetItemTiming(selectedItemIds.length > 0 ? selectedItemIds : [selectedItem.id])}
              >
                <ArrowCounterClockwise size={12} />
                Reset timing to auto
              </Button>
            )}
            <div className="grid grid-cols-2 gap-1.5">
              <Button
                variant="secondary"
                onClick={() => {
                  const res = splitAtPlayhead();
                  if (!res.ok) showToast(res.message, { tone: 'error' });
                }}
              >
                <Scissors size={12} />
                Split
              </Button>
              <Button variant="secondary" onClick={() => duplicateSelected()}>
                <Copy size={12} />
                Duplicate
              </Button>
            </div>
            <Button
              variant="destructive"
              fullWidth
              onClick={() => deleteScriptItem(selectedItem.id)}
            >
              <Trash size={13} />
              Delete item
            </Button>
          </div>
        </div>
      </aside>
    );
  }

  // Default: Project summary inspector
  const { settings } = project;
  return (
    <aside className="flex h-full w-full flex-col overflow-hidden bg-[#141416]">
      <div className="flex h-[36px] shrink-0 items-center justify-between border-b border-[#232327] px-3">
        <h2 className="text-[11px] font-medium text-[#8E8E93]">Inspector</h2>
        <span className="text-[11px] text-[#55555A]">Project</span>
      </div>

      <div className="flex flex-1 flex-col gap-5 overflow-y-auto p-3">
        <section className="flex flex-col gap-2">
          <h3 className="text-[11px] font-medium text-[#8E8E93]">Summary</h3>
          <div className="flex items-center justify-between text-[12px]">
            <span className="text-[#8E8E93]">Chat type</span>
            <span className="capitalize text-[#F2F2F3]">{project.script.chat.type}</span>
          </div>
          <div className="flex items-center justify-between text-[12px]">
            <span className="text-[#8E8E93]">People</span>
            <span className="tabular-nums text-[#F2F2F3]">{project.script.people.length}</span>
          </div>
          <div className="flex items-center justify-between text-[12px]">
            <span className="text-[#8E8E93]">Script items</span>
            <span className="tabular-nums text-[#F2F2F3]">{project.script.timeline.length}</span>
          </div>
        </section>

        {activeBgMedia && (
          <>
            <div className="h-[1px] bg-[#232327]" />
            <section className="flex flex-col gap-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-[11px] font-medium text-[#8E8E93]">Background video</h3>
                <button
                  type="button"
                  onClick={() =>
                    updateSettings('Remove background video', { backgroundMediaId: null })
                  }
                  className="text-[11px] text-[#E06C6C] hover:underline"
                >
                  Remove
                </button>
              </div>
              <p className="truncate text-[11.5px] text-[#F2F2F3]">{activeBgMedia.name}</p>

              <ToggleRow
                label="Loop video"
                checked={settings.backgroundLoop}
                onChange={() =>
                  updateSettings(
                    settings.backgroundLoop ? 'Disable background loop' : 'Enable background loop',
                    { backgroundLoop: !settings.backgroundLoop }
                  )
                }
              />
              <ToggleRow
                label="Mute audio"
                checked={settings.backgroundMuted}
                onChange={() =>
                  updateSettings(
                    settings.backgroundMuted ? 'Unmute background video' : 'Mute background video',
                    { backgroundMuted: !settings.backgroundMuted }
                  )
                }
              />

              <label className="flex flex-col gap-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-[#8E8E93]">Speed</span>
                  <span className="tabular-nums text-[#F2F2F3]">
                    {settings.backgroundSpeed.toFixed(2)}×
                  </span>
                </div>
                <input
                  type="range"
                  min={0.25}
                  max={2}
                  step={0.05}
                  value={settings.backgroundSpeed}
                  onChange={(e) =>
                    updateSettings('Adjust background speed', {
                      backgroundSpeed: Number(e.target.value),
                    })
                  }
                  className="h-1 w-full cursor-pointer appearance-none rounded-full bg-[#2C2C31] accent-white"
                />
              </label>

              <label className="flex flex-col gap-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-[#8E8E93]">Zoom</span>
                  <span className="tabular-nums text-[#F2F2F3]">
                    {Math.round(settings.backgroundZoom * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={2.2}
                  step={0.05}
                  value={settings.backgroundZoom}
                  onChange={(e) =>
                    updateSettings('Adjust background zoom', {
                      backgroundZoom: Number(e.target.value),
                    })
                  }
                  className="h-1 w-full cursor-pointer appearance-none rounded-full bg-[#2C2C31] accent-white"
                />
              </label>

              <label className="flex flex-col gap-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-[#8E8E93]">Horizontal crop</span>
                  <span className="tabular-nums text-[#F2F2F3]">
                    {Math.round(settings.backgroundCropX * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={-1}
                  max={1}
                  step={0.05}
                  value={settings.backgroundCropX}
                  onChange={(e) =>
                    updateSettings('Adjust horizontal crop', {
                      backgroundCropX: Number(e.target.value),
                    })
                  }
                  className="h-1 w-full cursor-pointer appearance-none rounded-full bg-[#2C2C31] accent-white"
                />
              </label>

              <label className="flex flex-col gap-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-[#8E8E93]">Vertical crop</span>
                  <span className="tabular-nums text-[#F2F2F3]">
                    {Math.round(settings.backgroundCropY * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={-1}
                  max={1}
                  step={0.05}
                  value={settings.backgroundCropY}
                  onChange={(e) =>
                    updateSettings('Adjust vertical crop', {
                      backgroundCropY: Number(e.target.value),
                    })
                  }
                  className="h-1 w-full cursor-pointer appearance-none rounded-full bg-[#2C2C31] accent-white"
                />
              </label>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-[#8E8E93]">Start offset (s)</span>
                <div className="flex items-center gap-1">
                  <input
                    type="number"
                    min={0}
                    max={3600}
                    step={0.5}
                    value={settings.backgroundStartOffset}
                    onChange={(e) =>
                      updateSettings('Adjust background start offset', {
                        backgroundStartOffset: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                    className="h-[24px] w-[64px] rounded-[4px] bg-[#1C1C1F] px-1.5 text-right tabular-nums text-[11px] text-[#F2F2F3] focus:outline-none"
                  />
                  <IconButton
                    label="Random start point"
                    onClick={() => {
                      const maxSec = activeBgMedia.duration_ms
                        ? Math.max(1, activeBgMedia.duration_ms / 1000 - 2)
                        : 30;
                      const offset = Math.round(Math.random() * maxSec * 10) / 10;
                      updateSettings('Randomize background start', {
                        backgroundStartOffset: offset,
                      });
                    }}
                    className="h-[24px] w-[24px]"
                  >
                    <Shuffle size={12} />
                  </IconButton>
                </div>
              </div>
            </section>
          </>
        )}

      </div>
    </aside>
  );
}
