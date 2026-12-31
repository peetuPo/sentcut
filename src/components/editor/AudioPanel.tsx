import { useEffect, useRef, useState } from 'react';
import { ArrowCounterClockwise, SpeakerHigh, UploadSimple } from '@phosphor-icons/react';
import { soundEngine } from '../../lib/audioEngine.ts';
import { projectSettingsSchema } from '../../lib/schemas.ts';
import { useEditorStore } from '../../store/editorStore.ts';
import { useToastStore } from '../../store/toastStore.ts';
import { Button } from '../ui/Button.tsx';
import { IconButton } from '../ui/IconButton.tsx';
import { SettingsTransferButtons } from './SettingsTransferButtons.tsx';

const audioSettingsSchema = projectSettingsSchema.pick({
  sendSfxVolume: true,
  receiveSfxVolume: true,
  musicDuckingEnabled: true,
  musicDuckingLevel: true,
});

export function AudioPanel() {
  const project = useEditorStore((s) => s.project);
  const updateSettings = useEditorStore((s) => s.updateSettings);
  const showToast = useToastStore((s) => s.show);

  const [sendFileName, setSendFileName] = useState<string | null>(null);
  const [receiveFileName, setReceiveFileName] = useState<string | null>(null);
  const sendInputRef = useRef<HTMLInputElement>(null);
  const receiveInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!project) return;
    soundEngine.setSendVolume(project.settings.sendSfxVolume);
    soundEngine.setReceiveVolume(project.settings.receiveSfxVolume);
  }, [project?.settings.sendSfxVolume, project?.settings.receiveSfxVolume]);

  if (!project) return null;
  const { settings } = project;

  const handleUpload = async (kind: 'send' | 'receive', file: File | undefined) => {
    if (!file) return;
    try {
      const name = await soundEngine.loadCustomSound(kind, file);
      if (kind === 'send') setSendFileName(name);
      else setReceiveFileName(name);
      showToast(`Loaded custom ${kind} sound: ${name}`);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not decode audio file.',
        { tone: 'error' }
      );
    }
  };

  const resetSound = (kind: 'send' | 'receive') => {
    soundEngine.clearCustomSound(kind);
    if (kind === 'send') setSendFileName(null);
    else setReceiveFileName(null);
    showToast(`Reset ${kind} sound to default`);
  };

  return (
    <div className="flex h-full flex-col gap-5 overflow-y-auto p-3">
      <div className="flex items-center justify-between">
        <h3 className="text-[11px] font-medium text-[#8E8E93]">Audio settings</h3>
        <SettingsTransferButtons
          storageKey="messaging-video-studio:audio-settings-clipboard:v1"
          settingsName="audio settings"
          schema={audioSettingsSchema}
          settings={settings}
          onApply={(copiedSettings) =>
            updateSettings('Apply copied audio settings', copiedSettings)
          }
        />
      </div>

      {/* Send sound */}
      <section className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-[11px] font-medium text-[#8E8E93]">Send sound</h3>
          <IconButton
            label="Preview send sound"
            onClick={() => {
              soundEngine.setSendVolume(settings.sendSfxVolume);
              soundEngine.playSend(false);
            }}
            className="h-[24px] w-[24px]"
          >
            <SpeakerHigh size={13} />
          </IconButton>
        </div>

        <label className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-[#8E8E93]">Volume</span>
            <span className="tabular-nums text-[#F2F2F3]">
              {Math.round(settings.sendSfxVolume * 100)}%
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={settings.sendSfxVolume}
            onChange={(e) => {
              const v = Number(e.target.value);
              soundEngine.setSendVolume(v);
              updateSettings('Adjust send sound volume', { sendSfxVolume: v });
            }}
            className="h-1 w-full cursor-pointer appearance-none rounded-full bg-[#2C2C31] accent-white"
          />
        </label>

        <input
          ref={sendInputRef}
          type="file"
          accept="audio/*"
          className="hidden"
          onChange={(e) => {
            void handleUpload('send', e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <div className="flex items-center gap-1.5">
          <Button
            variant="secondary"
            className="flex-1 justify-start text-[11px]"
            onClick={() => sendInputRef.current?.click()}
          >
            <UploadSimple size={12} />
            <span className="truncate">{sendFileName ?? 'Upload custom'}</span>
          </Button>
          {sendFileName && (
            <IconButton label="Reset to default send sound" onClick={() => resetSound('send')}>
              <ArrowCounterClockwise size={13} />
            </IconButton>
          )}
        </div>
      </section>

      <div className="h-[1px] bg-[#232327]" />

      {/* Receive sound */}
      <section className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-[11px] font-medium text-[#8E8E93]">Receive sound</h3>
          <IconButton
            label="Preview receive sound"
            onClick={() => {
              soundEngine.setReceiveVolume(settings.receiveSfxVolume);
              soundEngine.playReceive(false);
            }}
            className="h-[24px] w-[24px]"
          >
            <SpeakerHigh size={13} />
          </IconButton>
        </div>

        <label className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-[#8E8E93]">Volume</span>
            <span className="tabular-nums text-[#F2F2F3]">
              {Math.round(settings.receiveSfxVolume * 100)}%
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={settings.receiveSfxVolume}
            onChange={(e) => {
              const v = Number(e.target.value);
              soundEngine.setReceiveVolume(v);
              updateSettings('Adjust receive sound volume', { receiveSfxVolume: v });
            }}
            className="h-1 w-full cursor-pointer appearance-none rounded-full bg-[#2C2C31] accent-white"
          />
        </label>

        <input
          ref={receiveInputRef}
          type="file"
          accept="audio/*"
          className="hidden"
          onChange={(e) => {
            void handleUpload('receive', e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <div className="flex items-center gap-1.5">
          <Button
            variant="secondary"
            className="flex-1 justify-start text-[11px]"
            onClick={() => receiveInputRef.current?.click()}
          >
            <UploadSimple size={12} />
            <span className="truncate">{receiveFileName ?? 'Upload custom'}</span>
          </Button>
          {receiveFileName && (
            <IconButton
              label="Reset to default receive sound"
              onClick={() => resetSound('receive')}
            >
              <ArrowCounterClockwise size={13} />
            </IconButton>
          )}
        </div>
      </section>

      <div className="h-[1px] bg-[#232327]" />

      {/* Music ducking */}
      <section className="flex flex-col gap-2.5">
        <label className="flex cursor-pointer items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-[#8E8E93]">Lower music during voices</span>
          <button
            type="button"
            role="switch"
            aria-checked={settings.musicDuckingEnabled}
            onClick={() =>
              updateSettings(
                settings.musicDuckingEnabled ? 'Disable music ducking' : 'Enable music ducking',
                { musicDuckingEnabled: !settings.musicDuckingEnabled }
              )
            }
            className={`relative h-[18px] w-[32px] shrink-0 rounded-full transition-colors duration-[120ms] ${
              settings.musicDuckingEnabled ? 'bg-[#FFFFFF]' : 'bg-[#2C2C31]'
            }`}
          >
            <span
              className={`absolute top-[2px] h-[14px] w-[14px] rounded-full transition-transform duration-[120ms] ${
                settings.musicDuckingEnabled
                  ? 'left-[16px] bg-[#0B0B0C]'
                  : 'left-[2px] bg-[#8E8E93]'
              }`}
            />
          </button>
        </label>

        {settings.musicDuckingEnabled && (
          <label className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[#8E8E93]">Volume during voices</span>
              <span className="tabular-nums text-[#F2F2F3]">
                {Math.round(settings.musicDuckingLevel * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={settings.musicDuckingLevel}
              onChange={(e) =>
                updateSettings('Adjust music ducking level', {
                  musicDuckingLevel: Number(e.target.value),
                })
              }
              className="h-1 w-full cursor-pointer appearance-none rounded-full bg-[#2C2C31] accent-white"
            />
          </label>
        )}
      </section>
    </div>
  );
}
