import { ClipboardText, CopySimple } from '@phosphor-icons/react';
import type { ZodType } from 'zod';
import { useToastStore } from '../../store/toastStore.ts';
import { IconButton } from '../ui/IconButton.tsx';

export function SettingsTransferButtons<T>({
  storageKey,
  settingsName,
  schema,
  settings,
  onApply,
}: {
  storageKey: string;
  settingsName: string;
  schema: ZodType<T>;
  settings: unknown;
  onApply: (settings: T) => void;
}) {
  const showToast = useToastStore((state) => state.show);

  const copySettings = () => {
    try {
      const parsedSettings = schema.parse(settings);
      localStorage.setItem(
        storageKey,
        JSON.stringify({ version: 1, settings: parsedSettings })
      );
      showToast(`Copied ${settingsName}. Open another project and apply them.`);
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : `Could not copy ${settingsName}.`,
        { tone: 'error' }
      );
    }
  };

  const applySettings = () => {
    try {
      const stored = localStorage.getItem(storageKey);
      if (!stored) throw new Error(`Copy ${settingsName} from another project first.`);

      const payload: unknown = JSON.parse(stored);
      if (
        typeof payload !== 'object' ||
        payload === null ||
        !('version' in payload) ||
        payload.version !== 1 ||
        !('settings' in payload)
      ) {
        throw new Error(`Copied ${settingsName} are invalid. Copy them again.`);
      }

      const parsedSettings = schema.safeParse(payload.settings);
      if (!parsedSettings.success) {
        throw new Error(`Copied ${settingsName} are invalid. Copy them again.`);
      }

      onApply(parsedSettings.data);
      showToast(`Applied copied ${settingsName}.`);
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : `Could not apply copied ${settingsName}.`,
        { tone: 'error' }
      );
    }
  };

  return (
    <div className="flex items-center gap-0.5">
      <IconButton label={`Copy ${settingsName}`} onClick={copySettings}>
        <CopySimple size={13} />
      </IconButton>
      <IconButton label={`Apply copied ${settingsName}`} onClick={applySettings}>
        <ClipboardText size={13} />
      </IconButton>
    </div>
  );
}
