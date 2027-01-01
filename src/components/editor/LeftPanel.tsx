import { motion } from 'framer-motion';
import { CANVAS_DIMENSIONS, UI_EASE } from '../../config/app.ts';
import { formatRelativeTime } from '../../lib/format.ts';
import { projectSettingsSchema } from '../../lib/schemas.ts';
import { useEditorStore } from '../../store/editorStore.ts';
import { useLayoutStore } from '../../store/layoutStore.ts';
import type { SafeAreaGuideMode } from '../../types/project.ts';
import { Button } from '../ui/Button.tsx';
import { AudioPanel } from './AudioPanel.tsx';
import { ChatStylePanel } from './ChatStylePanel.tsx';
import { MediaPanel } from './MediaPanel.tsx';
import { ScriptPanel } from './ScriptPanel.tsx';
import { VoicesPanel } from './VoicesPanel.tsx';
import { SettingsTransferButtons } from './SettingsTransferButtons.tsx';

const outputSettingsSchema = projectSettingsSchema.pick({
  fps: true,
  previewHalfRes: true,
  backgroundColor: true,
  backgroundDim: true,
  safeAreaGuide: true,
});

const BG_SWATCHES = ['#161618', '#000000', '#1D2230', '#231D29', '#1D2621', '#2B241C'];

const GUIDE_OPTIONS: { value: SafeAreaGuideMode; label: string }[] = [
  { value: 'none', label: 'Off' },
  { value: 'tiktok', label: 'TikTok' },
  { value: 'reels', label: 'Reels' },
  { value: 'shorts', label: 'Shorts' },
];

const TAB_TITLES = {
  script: 'Script',
  'chat-style': 'Chat style',
  media: 'Media',
  voices: 'Voices',
  audio: 'Audio',
  project: 'Project',
  history: 'History',
} as const;

export function LeftPanel() {
  const activeLeftTab = useLayoutStore((s) => s.activeLeftTab);
  const resetSizes = useLayoutStore((s) => s.resetSizes);

  const project = useEditorStore((s) => s.project);
  const history = useEditorStore((s) => s.history);
  const historyIndex = useEditorStore((s) => s.historyIndex);
  const updateSettings = useEditorStore((s) => s.updateSettings);
  const jumpToHistory = useEditorStore((s) => s.jumpToHistory);

  if (!project) return null;
  const { settings } = project;

  return (
    <aside className="flex h-full w-full flex-col overflow-hidden bg-[#141416]">
      {activeLeftTab !== 'voices' && (
        <div className="flex h-[36px] shrink-0 items-center justify-between border-b border-[#232327] px-3">
          <h2 className="text-[11px] font-medium text-[#8E8E93]">
            {TAB_TITLES[activeLeftTab]}
          </h2>
          {activeLeftTab === 'history' && history.length > 0 && (
            <span className="tabular-nums text-[11px] text-[#55555A]">
              {historyIndex + 1} / {history.length}
            </span>
          )}
        </div>
      )}

      <motion.div
        key={activeLeftTab}
        initial={{ opacity: 0, x: -4 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.18, ease: UI_EASE }}
        className={`min-h-0 flex-1 flex-col overflow-hidden ${
          activeLeftTab === 'voices' ? 'hidden' : 'flex'
        }`}
      >
        {activeLeftTab === 'script' ? (
          <ScriptPanel />
        ) : activeLeftTab === 'chat-style' ? (
          <ChatStylePanel />
        ) : activeLeftTab === 'media' ? (
          <MediaPanel />
        ) : activeLeftTab === 'audio' ? (
          <AudioPanel />
        ) : activeLeftTab === 'project' ? (
          <div className="flex flex-1 flex-col gap-5 overflow-y-auto p-3">
            {/* Format */}
            <section className="flex flex-col gap-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-[11px] font-medium text-[#8E8E93]">Output</h3>
                <SettingsTransferButtons
                  storageKey="messaging-video-studio:output-settings-clipboard:v1"
                  settingsName="output and canvas settings"
                  schema={outputSettingsSchema}
                  settings={settings}
                  onApply={(copiedSettings) =>
                    updateSettings('Apply copied output and canvas settings', copiedSettings)
                  }
                />
              </div>

              <div className="flex items-center justify-between">
                <span className="text-[12px] text-[#8E8E93]">Resolution</span>
                <span className="tabular-nums text-[12px] text-[#F2F2F3]">
                  {CANVAS_DIMENSIONS.width} × {CANVAS_DIMENSIONS.height}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] text-[#8E8E93]">Frame rate</span>
                <div className="flex rounded-[6px] bg-[#1C1C1F] p-0.5">
                  {([30, 60] as const).map((fps) => (
                    <button
                      key={fps}
                      type="button"
                      onClick={() => updateSettings(`Set frame rate to ${fps} fps`, { fps })}
                      className={`h-[24px] rounded-[4px] px-2.5 tabular-nums text-[11px] font-medium transition-colors duration-[120ms] ${
                        settings.fps === fps
                          ? 'bg-[#2E2E33] text-[#F2F2F3]'
                          : 'text-[#8E8E93] hover:text-[#F2F2F3]'
                      }`}
                    >
                      {fps} fps
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex cursor-pointer items-center justify-between gap-2">
                <span className="text-[12px] text-[#8E8E93]">Half-resolution preview</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.previewHalfRes}
                  onClick={() =>
                    updateSettings(
                      settings.previewHalfRes
                        ? 'Disable half-resolution preview'
                        : 'Enable half-resolution preview',
                      { previewHalfRes: !settings.previewHalfRes }
                    )
                  }
                  className={`relative h-[18px] w-[32px] shrink-0 rounded-full transition-colors duration-[120ms] ${
                    settings.previewHalfRes ? 'bg-[#FFFFFF]' : 'bg-[#2C2C31]'
                  }`}
                >
                  <span
                    className={`absolute top-[2px] h-[14px] w-[14px] rounded-full transition-transform duration-[120ms] ${
                      settings.previewHalfRes
                        ? 'left-[16px] bg-[#0B0B0C]'
                        : 'left-[2px] bg-[#8E8E93]'
                    }`}
                  />
                </button>
              </label>
            </section>

            <div className="h-[1px] bg-[#232327]" />

            {/* Canvas Backdrop */}
            <section className="flex flex-col gap-2.5">
              <h3 className="text-[11px] font-medium text-[#8E8E93]">Canvas backdrop</h3>

              <div className="flex items-center gap-2">
                {BG_SWATCHES.map((hex) => {
                  const selected = settings.backgroundColor.toLowerCase() === hex.toLowerCase();
                  return (
                    <button
                      key={hex}
                      type="button"
                      aria-label={`Set background color ${hex}`}
                      onClick={() =>
                        updateSettings(`Change backdrop to ${hex}`, { backgroundColor: hex })
                      }
                      style={{ backgroundColor: hex }}
                      className={`h-[24px] w-[24px] rounded-[6px] transition-transform duration-[120ms] active:scale-95 ${
                        selected
                          ? 'ring-2 ring-white ring-offset-2 ring-offset-[#141416]'
                          : 'ring-1 ring-white/15 hover:ring-white/35'
                      }`}
                    />
                  );
                })}
                <input
                  type="color"
                  value={settings.backgroundColor}
                  onChange={(e) =>
                    updateSettings('Change backdrop color', {
                      backgroundColor: e.target.value,
                    })
                  }
                  aria-label="Custom background color"
                  className="ml-auto h-[24px] w-[28px] cursor-pointer rounded-[4px] border-0 bg-transparent p-0"
                />
              </div>

              <label className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#8E8E93]">Dim overlay</span>
                  <span className="tabular-nums text-[#F2F2F3]">
                    {Math.round(settings.backgroundDim * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={0.85}
                  step={0.05}
                  value={settings.backgroundDim}
                  onChange={(e) =>
                    updateSettings('Adjust backdrop dim', {
                      backgroundDim: Number(e.target.value),
                    })
                  }
                  className="h-1 w-full cursor-pointer appearance-none rounded-full bg-[#2C2C31] accent-white"
                />
              </label>
            </section>

            <div className="h-[1px] bg-[#232327]" />

            {/* Safe-area guides */}
            <section className="flex flex-col gap-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-[11px] font-medium text-[#8E8E93]">Safe-area guides</h3>
                <span className="text-[11px] text-[#55555A]">Preview only</span>
              </div>

              <div className="grid grid-cols-4 gap-1 rounded-[6px] bg-[#1C1C1F] p-0.5">
                {GUIDE_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() =>
                      updateSettings(`Set safe-area guide to ${opt.label}`, {
                        safeAreaGuide: opt.value,
                      })
                    }
                    className={`h-[24px] rounded-[4px] text-[11px] font-medium transition-colors duration-[120ms] ${
                      settings.safeAreaGuide === opt.value
                        ? 'bg-[#2E2E33] text-[#F2F2F3]'
                        : 'text-[#8E8E93] hover:text-[#F2F2F3]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </section>

            <div className="h-[1px] bg-[#232327]" />

            {/* Workspace layout */}
            <section className="flex flex-col gap-2">
              <h3 className="text-[11px] font-medium text-[#8E8E93]">Workspace</h3>
              <Button variant="secondary" onClick={resetSizes} className="justify-start">
                Reset panel sizes
              </Button>
            </section>
          </div>
        ) : (
          <div className="flex flex-1 flex-col gap-1 overflow-y-auto p-3">
            <button
              type="button"
              onClick={() => jumpToHistory(-1)}
              className={`flex items-center justify-between rounded-[6px] px-2.5 py-2 text-left text-[12px] transition-colors duration-[120ms] ${
                historyIndex === -1
                  ? 'bg-[#252529] text-[#F2F2F3]'
                  : 'text-[#8E8E93] hover:bg-[#1C1C1F] hover:text-[#F2F2F3]'
              }`}
            >
              <span>Initial state</span>
            </button>

            {history.length === 0 ? (
              <p className="px-2.5 py-4 text-[11px] text-[#55555A]">
                Edits you make in this session will appear here.
              </p>
            ) : (
              history.map((entry, idx) => {
                const isCurrent = idx === historyIndex;
                const isFuture = idx > historyIndex;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => jumpToHistory(idx)}
                    className={`flex items-center justify-between gap-2 rounded-[6px] px-2.5 py-2 text-left text-[12px] transition-colors duration-[120ms] ${
                      isCurrent
                        ? 'bg-[#252529] text-[#F2F2F3]'
                        : isFuture
                        ? 'text-[#55555A] hover:bg-[#1C1C1F] hover:text-[#8E8E93]'
                        : 'text-[#8E8E93] hover:bg-[#1C1C1F] hover:text-[#F2F2F3]'
                    }`}
                  >
                    <span className="truncate">{entry.label}</span>
                    <span className="shrink-0 tabular-nums text-[10px] text-[#55555A]">
                      {formatRelativeTime(new Date(entry.timestamp).toISOString())}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        )}
      </motion.div>
      <div
        className={`min-h-0 flex-1 flex-col overflow-hidden ${
          activeLeftTab === 'voices' ? 'flex' : 'hidden'
        }`}
      >
        <VoicesPanel />
      </div>
    </aside>
  );
}
