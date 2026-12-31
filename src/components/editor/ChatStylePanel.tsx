import { useEditorStore } from '../../store/editorStore.ts';
import { projectSettingsSchema } from '../../lib/schemas.ts';
import { SettingsTransferButtons } from './SettingsTransferButtons.tsx';

const MESSAGE_STYLE_CLIPBOARD_KEY = 'messaging-video-studio:message-style-clipboard:v1';

const messageStyleSettingsSchema = projectSettingsSchema.pick({
  displayMode: true,
  cardScale: true,
  cardOffsetY: true,
  cardRadius: true,
  cardShadow: true,
  chatTheme: true,
  smsMode: true,
  showKeyboard: true,
  statusBarTime: true,
  statusBarBattery: true,
  unreadCount: true,
});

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

function SliderRow({
  label,
  valueLabel,
  min,
  max,
  step,
  value,
  onChange,
}: {
  label: string;
  valueLabel: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-[#8E8E93]">{label}</span>
        <span className="tabular-nums text-[#F2F2F3]">{valueLabel}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-1 w-full cursor-pointer appearance-none rounded-full bg-[#2C2C31] accent-white"
      />
    </label>
  );
}

export function ChatStylePanel() {
  const project = useEditorStore((s) => s.project);
  const updateSettings = useEditorStore((s) => s.updateSettings);

  if (!project) return null;
  const { settings } = project;

  return (
    <div className="flex h-full flex-col gap-5 overflow-y-auto p-3">
      <div className="flex items-center justify-between">
        <h3 className="text-[11px] font-medium text-[#8E8E93]">Message app style</h3>
        <SettingsTransferButtons
          storageKey={MESSAGE_STYLE_CLIPBOARD_KEY}
          settingsName="message app settings"
          schema={messageStyleSettingsSchema}
          settings={settings}
          onApply={(copiedSettings) =>
            updateSettings('Apply copied message app settings', copiedSettings)
          }
        />
      </div>

      {/* Display mode */}
      <section className="flex flex-col gap-2.5">
        <h3 className="text-[11px] font-medium text-[#8E8E93]">Display mode</h3>
        <div className="grid grid-cols-2 gap-1 rounded-[6px] bg-[#1C1C1F] p-0.5">
          {(
            [
              { value: 'card', label: 'Floating card' },
              { value: 'full', label: 'Full screen' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() =>
                updateSettings(`Switch display mode to ${opt.label}`, {
                  displayMode: opt.value,
                })
              }
              className={`h-[24px] rounded-[4px] text-[11px] font-medium transition-colors duration-[120ms] ${
                settings.displayMode === opt.value
                  ? 'bg-[#2E2E33] text-[#F2F2F3]'
                  : 'text-[#8E8E93] hover:text-[#F2F2F3]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {settings.displayMode === 'card' && (
          <div className="mt-1 flex flex-col gap-3">
            <SliderRow
              label="Card size"
              valueLabel={`${Math.round(settings.cardScale * 100)}%`}
              min={0.6}
              max={1.1}
              step={0.02}
              value={settings.cardScale}
              onChange={(cardScale) => updateSettings('Adjust card size', { cardScale })}
            />
            <SliderRow
              label="Vertical offset"
              valueLabel={`${settings.cardOffsetY}px`}
              min={-360}
              max={360}
              step={4}
              value={settings.cardOffsetY}
              onChange={(cardOffsetY) =>
                updateSettings('Adjust card position', { cardOffsetY })
              }
            />
            <SliderRow
              label="Corner radius"
              valueLabel={`${settings.cardRadius}pt`}
              min={0}
              max={44}
              step={1}
              value={settings.cardRadius}
              onChange={(cardRadius) => updateSettings('Adjust card radius', { cardRadius })}
            />
            <SliderRow
              label="Shadow"
              valueLabel={`${Math.round(settings.cardShadow * 100)}%`}
              min={0}
              max={0.8}
              step={0.05}
              value={settings.cardShadow}
              onChange={(cardShadow) => updateSettings('Adjust card shadow', { cardShadow })}
            />
          </div>
        )}
      </section>

      <div className="h-[1px] bg-[#232327]" />

      {/* Theme */}
      <section className="flex flex-col gap-2.5">
        <h3 className="text-[11px] font-medium text-[#8E8E93]">Appearance</h3>
        <div className="grid grid-cols-2 gap-1 rounded-[6px] bg-[#1C1C1F] p-0.5">
          {(['light', 'dark'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => updateSettings(`Set chat theme to ${mode}`, { chatTheme: mode })}
              className={`h-[24px] rounded-[4px] text-[11px] font-medium capitalize transition-colors duration-[120ms] ${
                settings.chatTheme === mode
                  ? 'bg-[#2E2E33] text-[#F2F2F3]'
                  : 'text-[#8E8E93] hover:text-[#F2F2F3]'
              }`}
            >
              {mode}
            </button>
          ))}
        </div>

        <ToggleRow
          label="SMS mode (green bubbles)"
          checked={settings.smsMode}
          onChange={() =>
            updateSettings(
              settings.smsMode ? 'Disable SMS mode' : 'Enable SMS mode',
              { smsMode: !settings.smsMode }
            )
          }
        />
        <ToggleRow
          label="Show keyboard"
          checked={settings.showKeyboard}
          onChange={() =>
            updateSettings(
              settings.showKeyboard ? 'Hide keyboard' : 'Show keyboard',
              { showKeyboard: !settings.showKeyboard }
            )
          }
        />
      </section>

      <div className="h-[1px] bg-[#232327]" />

      {/* Status bar & header */}
      <section className="flex flex-col gap-2.5">
        <h3 className="text-[11px] font-medium text-[#8E8E93]">Status bar & header</h3>
        <label className="flex items-center justify-between gap-2">
          <span className="text-[12px] text-[#8E8E93]">Clock</span>
          <input
            type="text"
            maxLength={8}
            value={settings.statusBarTime}
            onChange={(e) =>
              updateSettings('Update status bar clock', { statusBarTime: e.target.value })
            }
            className="h-[28px] w-[88px] rounded-[6px] bg-[#1C1C1F] px-2 text-right tabular-nums text-[12px] text-[#F2F2F3] ring-1 ring-transparent focus:ring-[#3A3A41] focus:outline-none"
          />
        </label>
        <SliderRow
          label="Battery"
          valueLabel={`${settings.statusBarBattery}%`}
          min={5}
          max={100}
          step={1}
          value={settings.statusBarBattery}
          onChange={(statusBarBattery) =>
            updateSettings('Update battery level', { statusBarBattery })
          }
        />
        <label className="flex items-center justify-between gap-2">
          <span className="text-[12px] text-[#8E8E93]">Unread badge</span>
          <input
            type="number"
            min={0}
            max={999}
            value={settings.unreadCount}
            onChange={(e) => {
              const val = Math.max(0, Math.min(999, Math.floor(Number(e.target.value) || 0)));
              updateSettings('Update unread count', { unreadCount: val });
            }}
            className="h-[28px] w-[88px] rounded-[6px] bg-[#1C1C1F] px-2 text-right tabular-nums text-[12px] text-[#F2F2F3] ring-1 ring-transparent focus:ring-[#3A3A41] focus:outline-none"
          />
        </label>
      </section>
    </div>
  );
}
