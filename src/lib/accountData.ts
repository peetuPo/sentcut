import { mediaRepository } from './mediaStore.ts';
import { clearLocalProjects } from './repository.ts';

const USER_DATA_CLIPBOARD_KEYS = [
  'messaging-video-studio:message-style-clipboard:v1',
  'messaging-video-studio:voice-settings-clipboard:v1',
  'messaging-video-studio:audio-settings-clipboard:v1',
  'messaging-video-studio:output-settings-clipboard:v1',
];

export async function clearCurrentBrowserAccountData(userId: string): Promise<void> {
  await Promise.all([
    Promise.resolve().then(() => clearLocalProjects(userId)),
    mediaRepository.clearLocalForUser(userId),
  ]);
  localStorage.removeItem(`mvs.layout.v1.${userId}`);
  for (const key of USER_DATA_CLIPBOARD_KEYS) {
    localStorage.removeItem(key);
  }
}
