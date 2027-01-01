import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowClockwise,
  CheckCircle,
  Play,
  Stop,
  Trash,
  UploadSimple,
  WarningCircle,
  Waveform,
} from '@phosphor-icons/react';
import { z } from 'zod';
import { UI_EASE } from '../../config/app.ts';
import { compileTimeline } from '../../engine/compiler.ts';
import { formatDate } from '../../lib/format.ts';
import { projectSettingsSchema, scriptPersonSchema } from '../../lib/schemas.ts';
import { mediaRepository } from '../../lib/mediaStore.ts';
import {
  base64ToWavFile,
  computeVoiceHash,
  getCompileOptionsForProject,
  getEffectiveVoiceConfig,
  requestTtsAudio,
  requestTtsCharacterUsage,
  requestTtsVoices,
  stripEmojisForSpeech,
  type TtsCharacterUsage,
  TtsRequestError,
  type TtsVoiceOption,
  VOICE_OPTIONS,
} from '../../lib/voiceUtils.ts';
import { useAuthStore } from '../../store/authStore.ts';
import { useEditorStore } from '../../store/editorStore.ts';
import { useMediaStore } from '../../store/mediaStore.ts';
import { useToastStore } from '../../store/toastStore.ts';
import { Button } from '../ui/Button.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { IconButton } from '../ui/IconButton.tsx';
import { Select } from '../ui/Select.tsx';
import { SettingsTransferButtons } from './SettingsTransferButtons.tsx';

type LineStatus = 'idle' | 'generating' | 'error';

const voiceProfileSchema = scriptPersonSchema.pick({
  name: true,
  isMe: true,
  voice: true,
  voiceStyle: true,
  voiceSpeed: true,
});
const voiceLineSettingsSchema = z.object({
  personKey: z.string(),
  text: z.string(),
  voiceOverride: z.string().nullable(),
  voiceTone: z.string().nullable(),
  skipVoice: z.boolean().nullable(),
});
const voiceSettingsSchema = z.object({
  settings: projectSettingsSchema.pick({
    skipEmojiInVoice: true,
    voiceGapSec: true,
  }),
  people: z.array(voiceProfileSchema),
  lines: z.array(voiceLineSettingsSchema),
});

function getVoiceProfileKey(person: { name: string; isMe?: boolean }): string {
  return person.isMe
    ? 'me'
    : `person:${person.name.normalize('NFC').trim().toLowerCase()}`;
}

function formatApproxVoiceMinuteCount(characters: number): string {
  return Number((characters / 1000).toFixed(1)).toString();
}

export function VoicesPanel() {
  const user = useAuthStore((s) => s.user);
  const project = useEditorStore((s) => s.project);
  const updatePerson = useEditorStore((s) => s.updatePerson);
  const updateSettings = useEditorStore((s) => s.updateSettings);
  const commitChange = useEditorStore((s) => s.commitChange);
  const updateScriptItem = useEditorStore((s) => s.updateScriptItem);
  const setVoiceClip = useEditorStore((s) => s.setVoiceClip);
  const removeVoiceClip = useEditorStore((s) => s.removeVoiceClip);
  const realignVoices = useEditorStore((s) => s.realignVoices);
  const selectItem = useEditorStore((s) => s.selectItem);
  const mediaItems = useMediaStore((s) => s.items);
  const loadMedia = useMediaStore((s) => s.load);
  const showToast = useToastStore((s) => s.show);

  const [statusByItem, setStatusByItem] = useState<Record<string, LineStatus>>({});
  const [errorByItem, setErrorByItem] = useState<Record<string, string>>({});
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchDone, setBatchDone] = useState(0);
  const [batchTotal, setBatchTotal] = useState(0);
  const [sampleLoadingId, setSampleLoadingId] = useState<string | null>(null);
  const [voiceOptions, setVoiceOptions] = useState<TtsVoiceOption[]>([...VOICE_OPTIONS]);
  const [voiceLoadError, setVoiceLoadError] = useState<string | null>(null);
  const [ttsUsage, setTtsUsage] = useState<TtsCharacterUsage | null>(null);
  const [usageError, setUsageError] = useState<string | null>(null);
  const [usageLoading, setUsageLoading] = useState(false);
  const [regenPrompt, setRegenPrompt] = useState<{
    eligibleCount: number;
    freshCount: number;
    missingCount: number;
  } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);
  const uploadInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const refreshTtsUsage = useCallback(async (signal?: AbortSignal) => {
    const usage = await requestTtsCharacterUsage(signal);
    setTtsUsage(usage);
    setUsageError(null);
    return usage;
  }, []);

  const syncUsageAfterRequestError = (error: unknown) => {
    if (error instanceof TtsRequestError && error.usage) {
      setTtsUsage(error.usage);
      setUsageError(null);
      return;
    }
    void refreshTtsUsage().catch((usageFetchError: unknown) => {
      setUsageError(
        usageFetchError instanceof Error
          ? usageFetchError.message
          : 'Could not refresh AI voice usage.'
      );
    });
  };

  useEffect(() => {
    if (!user) return;
    const controller = new AbortController();
    setTtsUsage(null);
    setUsageError(null);
    setUsageLoading(true);
    void refreshTtsUsage(controller.signal)
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setUsageError(
            error instanceof Error ? error.message : 'Could not load AI voice usage.'
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setUsageLoading(false);
      });
    return () => controller.abort();
  }, [user?.id, refreshTtsUsage]);

  useEffect(() => {
    if (!user) return;
    const controller = new AbortController();
    void requestTtsVoices(controller.signal)
      .then((options) => {
        if (options.length === 0) {
          setVoiceLoadError('No English voices were found for this Inworld workspace.');
          return;
        }
        setVoiceOptions(options);
        setVoiceLoadError(null);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setVoiceLoadError(err instanceof Error ? err.message : 'Could not load Inworld voices.');
      });
    return () => controller.abort();
  }, [user?.id]);

  const compiled = useMemo(
    () =>
      project
        ? compileTimeline(
            project.script,
            getCompileOptionsForProject(project.settings, project.timeline)
          )
        : null,
    [
      project?.script,
      project?.timeline.voiceClips,
      project?.timeline.tracks,
      project?.settings.voiceGapSec,
      project?.settings.sendSfxVolume,
      project?.settings.receiveSfxVolume,
    ]
  );

  if (!project || !compiled || !user) return null;

  const textItems = project.script.timeline.filter((i) => i.kind === 'text');
  const skipEmoji = project.settings.skipEmojiInVoice;

  const playAudioUrl = (url: string) => {
    if (activeAudioRef.current) {
      activeAudioRef.current.pause();
      activeAudioRef.current = null;
    }
    const audio = new Audio(url);
    activeAudioRef.current = audio;
    void audio.play().catch(() => {
      showToast('Could not play voice preview.', { tone: 'error' });
    });
  };

  const playVoiceSample = async (
    personId: string,
    name: string,
    voice: string,
    speed: number,
    tone: string
  ) => {
    setSampleLoadingId(personId);
    try {
      const sampleText = `Hey, this is ${name}. Ready when you are.`;
      const res = await requestTtsAudio({ text: sampleText, voice, speed, tone });
      if (res.usage) setTtsUsage(res.usage);
      const dataUrl = `data:${res.mimeType};base64,${res.audioBase64}`;
      playAudioUrl(dataUrl);
    } catch (err) {
      syncUsageAfterRequestError(err);
      showToast(err instanceof Error ? err.message : 'Sample preview failed.', { tone: 'error' });
    } finally {
      setSampleLoadingId(null);
    }
  };

  const generateSingleLine = async (
    itemId: string,
    force = false,
    signal?: AbortSignal
  ): Promise<'generated' | 'cached' | 'skipped' | 'failed'> => {
    const latest = useEditorStore.getState().project;
    if (!latest) return 'failed';
    const cfg = getEffectiveVoiceConfig(latest.script, itemId);
    if (!cfg || cfg.skip) return 'skipped';

    const cleanText = latest.settings.skipEmojiInVoice
      ? stripEmojisForSpeech(cfg.text)
      : cfg.text.trim();
    if (!cleanText) return 'skipped';

    const hash = computeVoiceHash(
      cleanText,
      cfg.voice,
      cfg.speed,
      latest.settings.skipEmojiInVoice,
      cfg.tone
    );

      const existing = latest.timeline.voiceClips[itemId];
      if (!force && existing && (existing.source === 'upload' || existing.hash === hash)) {
        return 'cached';
      }

      setStatusByItem((prev) => ({ ...prev, [itemId]: 'generating' }));
      setErrorByItem((prev) => {
        const next = { ...prev };
        delete next[itemId];
        return next;
      });

      try {
        const res = await requestTtsAudio({
          text: cleanText,
          voice: cfg.voice,
          speed: cfg.speed,
          tone: cfg.tone,
          signal,
        });
        if (res.usage) setTtsUsage(res.usage);

        const fileName = `voice_${itemId}_${Date.now()}.wav`;
        const wavFile = base64ToWavFile(res.audioBase64, res.mimeType, fileName);
        const uploaded = await mediaRepository.upload(user.id, 'voice', wavFile);
        await loadMedia(user.mode, user.id);

        const durationSec = uploaded.duration_ms
          ? Math.max(0.25, uploaded.duration_ms / 1000)
          : 1.5;

        const freshProj = useEditorStore.getState().project;
        const freshCompiled = freshProj
          ? compileTimeline(
              freshProj.script,
              getCompileOptionsForProject(freshProj.settings, freshProj.timeline)
            )
          : compiled;
        const ev = freshCompiled.byItemId[itemId];
        const startTime = ev ? ev.voiceStartTime : 0;

        setVoiceClip(
          {
            itemId,
            mediaId: uploaded.id,
            hash,
            voice: cfg.voice,
            style: cfg.tone,
            speed: cfg.speed,
            durationSec,
            source: 'tts',
            updatedAt: new Date().toISOString(),
          },
          startTime,
          cleanText.slice(0, 28)
        );

        setStatusByItem((prev) => ({ ...prev, [itemId]: 'idle' }));
        return 'generated';
      } catch (err) {
        syncUsageAfterRequestError(err);
        const message = err instanceof Error ? err.message : 'Generation failed.';
        setStatusByItem((prev) => ({ ...prev, [itemId]: 'error' }));
        setErrorByItem((prev) => ({ ...prev, [itemId]: message }));
        return 'failed';
      }
    };

    const runBatch = async (forceAll: boolean) => {
      if (batchRunning || textItems.length === 0) return;
      setRegenPrompt(null);

      // Realign immediately so existing lines match text even if nothing needs regeneration
      realignVoices();

      const latest = useEditorStore.getState().project;
      if (!latest) return;

      const targets = textItems.filter((item) => {
        const cfg = getEffectiveVoiceConfig(latest.script, item.id);
        if (!cfg || cfg.skip) return false;
        const cleanText = latest.settings.skipEmojiInVoice
          ? stripEmojisForSpeech(cfg.text)
          : cfg.text.trim();
        if (!cleanText) return false;
        if (forceAll) return true;
        const hash = computeVoiceHash(
          cleanText,
          cfg.voice,
          cfg.speed,
          latest.settings.skipEmojiInVoice,
          cfg.tone
        );
        const existing = latest.timeline.voiceClips[item.id];
        return !(existing && (existing.source === 'upload' || existing.hash === hash));
      });

      if (targets.length === 0) {
        showToast('All voice lines are already up to date and aligned to messages.');
        return;
      }

      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setBatchRunning(true);
      setBatchDone(0);
      setBatchTotal(targets.length);

      let generated = 0;
      let failed = 0;

      for (let i = 0; i < targets.length; i++) {
        if (ctrl.signal.aborted) break;
        const result = await generateSingleLine(targets[i].id, forceAll, ctrl.signal);
        if (result === 'generated') generated++;
        else if (result === 'failed') failed++;
        setBatchDone(i + 1);
      }

      // Final deterministic alignment pass after all lines finish
      realignVoices();

      abortRef.current = null;
      setBatchRunning(false);

      if (ctrl.signal.aborted) {
        showToast('Voice generation stopped. Existing clips aligned.');
      } else if (failed > 0) {
        showToast(`Generated ${generated}, failed ${failed}. Voices aligned to text.`, {
          tone: 'error',
        });
      } else {
        showToast(
          forceAll
            ? `Regenerated ${generated} voice lines and aligned to messages.`
            : `Generated ${generated} new lines and aligned all voices to messages.`
        );
      }
    };

    const handleGenerateAllClick = () => {
      if (batchRunning || textItems.length === 0) return;
      const latest = useEditorStore.getState().project;
      if (!latest) return;

      let eligibleCount = 0;
      let freshCount = 0;
      for (const item of textItems) {
        const cfg = getEffectiveVoiceConfig(latest.script, item.id);
        if (!cfg || cfg.skip) continue;
        const cleanText = latest.settings.skipEmojiInVoice
          ? stripEmojisForSpeech(cfg.text)
          : cfg.text.trim();
        if (!cleanText) continue;
        eligibleCount++;
        const hash = computeVoiceHash(
          cleanText,
          cfg.voice,
          cfg.speed,
          latest.settings.skipEmojiInVoice,
          cfg.tone
        );
        const existing = latest.timeline.voiceClips[item.id];
        if (existing && (existing.source === 'upload' || existing.hash === hash)) {
          freshCount++;
        }
      }

      if (eligibleCount === 0) {
        showToast('No unskipped text lines available to generate.');
        return;
      }

      if (freshCount > 0) {
        setRegenPrompt({
          eligibleCount,
          freshCount,
          missingCount: eligibleCount - freshCount,
        });
        return;
      }

      void runBatch(false);
    };

    const handleUploadCustomVoice = async (itemId: string, file: File | undefined) => {
      if (!file) return;
      try {
        const uploaded = await mediaRepository.upload(user.id, 'voice', file);
        await loadMedia(user.mode, user.id);
        const durationSec = uploaded.duration_ms
          ? Math.max(0.25, uploaded.duration_ms / 1000)
          : 1.5;
        const freshProj = useEditorStore.getState().project;
        const freshCompiled = freshProj
          ? compileTimeline(
              freshProj.script,
              getCompileOptionsForProject(freshProj.settings, freshProj.timeline)
            )
          : compiled;
        const ev = freshCompiled.byItemId[itemId];
        setVoiceClip(
          {
            itemId,
            mediaId: uploaded.id,
            hash: `upload_${uploaded.id}`,
            voice: 'custom',
            style: '',
            speed: 1,
            durationSec,
            source: 'upload',
            updatedAt: new Date().toISOString(),
          },
          ev ? ev.voiceStartTime : 0,
          file.name
        );
        showToast(`Attached custom voice: ${file.name}`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not upload audio.', {
          tone: 'error',
        });
      }
    };

  const handlePlayExisting = async (itemId: string) => {
    const meta = project.timeline.voiceClips[itemId];
    if (!meta) return;
    const found = mediaItems.find((m) => m.id === meta.mediaId);
    if (!found) {
      showToast('Voice audio file is missing from Media library.', { tone: 'error' });
      return;
    }
    const url = await mediaRepository.resolvePlaybackUrl(user.mode, found);
    if (url) playAudioUrl(url);
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex h-[56px] shrink-0 flex-col justify-center gap-1 border-b border-[#232327] px-3">
        <h2 className="text-[11px] font-medium text-[#8E8E93]">AI usage for this month</h2>
        <div
          className="min-w-0"
          title={
            ttsUsage
              ? `Monthly AI voice usage. ${ttsUsage.used}/${ttsUsage.limit} characters used. Approximately ${formatApproxVoiceMinuteCount(ttsUsage.used)}/≈${formatApproxVoiceMinuteCount(ttsUsage.limit)} minutes generated. Includes samples and voice directions. Estimated at 1,000 characters per minute. Resets ${formatDate(ttsUsage.resetsAt)}.`
              : usageError ?? 'Monthly AI voice usage'
          }
        >
          {ttsUsage ? (
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2 whitespace-nowrap tabular-nums text-[9px] leading-none">
                <span className="text-[#B8B8BE]">
                  {ttsUsage.used}/{ttsUsage.limit} characters
                </span>
                <span className="text-[#F2F2F3]">
                  {formatApproxVoiceMinuteCount(ttsUsage.used)}/≈
                  {formatApproxVoiceMinuteCount(ttsUsage.limit)} min
                </span>
              </div>
              <div
                role="progressbar"
                aria-label="Monthly AI voice characters used"
                aria-valuemin={0}
                aria-valuemax={ttsUsage.limit}
                aria-valuenow={ttsUsage.used}
                aria-valuetext={`${ttsUsage.used}/${ttsUsage.limit} characters used; approximately ${formatApproxVoiceMinuteCount(ttsUsage.used)}/≈${formatApproxVoiceMinuteCount(ttsUsage.limit)} minutes generated`}
                className="h-[4px] w-full overflow-hidden rounded-full bg-[#343439]"
              >
                <div
                  className="h-full bg-white transition-[width] duration-200"
                  style={{
                    width: `${Math.min(100, (ttsUsage.used / ttsUsage.limit) * 100)}%`,
                  }}
                />
              </div>
            </div>
          ) : usageError ? (
            <p role="alert" className="truncate text-[9.5px] text-[#E88A8A]">
              Usage unavailable
            </p>
          ) : (
            <p className="truncate text-[9.5px] text-[#8E8E93]">
              {usageLoading ? 'Loading monthly usage…' : 'Monthly usage unavailable'}
            </p>
          )}
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3">
        {/* Character voice assignments */}
        <section className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-[11px] font-medium text-[#8E8E93]">Characters</h3>
            <SettingsTransferButtons
              storageKey="messaging-video-studio:voice-settings-clipboard:v1"
              settingsName="all chatter voice settings"
              schema={voiceSettingsSchema}
              settings={{
                settings: {
                  skipEmojiInVoice: project.settings.skipEmojiInVoice,
                  voiceGapSec: project.settings.voiceGapSec,
                },
                people: project.script.people.map((person) => ({
                  name: person.name,
                  isMe: Boolean(person.isMe),
                  voice: person.voice ?? (person.isMe ? 'Ashley' : 'Dennis'),
                  voiceStyle: person.voiceStyle ?? '',
                  voiceSpeed: person.voiceSpeed ?? 1,
                })),
                lines: project.script.timeline.flatMap((item) => {
                  if (item.kind !== 'text') return [];
                  const person = project.script.people.find((entry) => entry.id === item.from);
                  if (!person) return [];
                  return [{
                    personKey: getVoiceProfileKey(person),
                    text: item.text,
                    voiceOverride: item.voiceOverride ?? null,
                    voiceTone: item.voiceTone ?? null,
                    skipVoice: item.skipVoice ?? null,
                  }];
                }),
              }}
              onApply={(copiedSettings) => {
                const profilesByKey = new Map<
                  string,
                  (typeof copiedSettings.people)[number][]
                >();
                for (const profile of copiedSettings.people) {
                  const key = getVoiceProfileKey(profile);
                  const profiles = profilesByKey.get(key) ?? [];
                  profiles.push(profile);
                  profilesByKey.set(key, profiles);
                }
                const linesByKey = new Map<
                  string,
                  (typeof copiedSettings.lines)[number][]
                >();
                for (const line of copiedSettings.lines) {
                  const key = JSON.stringify([line.personKey, line.text]);
                  const lines = linesByKey.get(key) ?? [];
                  lines.push(line);
                  linesByKey.set(key, lines);
                }

                commitChange('Apply copied voice settings', (snapshot) => ({
                  ...snapshot,
                  settings: { ...snapshot.settings, ...copiedSettings.settings },
                  script: {
                    ...snapshot.script,
                    people: snapshot.script.people.map((person) => {
                      const profile = profilesByKey
                        .get(getVoiceProfileKey(person))
                        ?.shift();
                      return profile
                        ? {
                            ...person,
                            voice: profile.voice,
                            voiceStyle: profile.voiceStyle,
                            voiceSpeed: profile.voiceSpeed,
                          }
                        : person;
                    }),
                    timeline: snapshot.script.timeline.map((item) => {
                      if (item.kind !== 'text') return item;
                      const person = snapshot.script.people.find(
                          (entry) => entry.id === item.from
                      );
                      if (!person) return item;
                      const key = JSON.stringify([getVoiceProfileKey(person), item.text]);
                      const line = linesByKey.get(key)?.shift();
                      if (!line) return item;

                      const updated = { ...item };
                      if (line.voiceOverride === null) delete updated.voiceOverride;
                      else updated.voiceOverride = line.voiceOverride;
                      if (line.voiceTone === null) delete updated.voiceTone;
                      else updated.voiceTone = line.voiceTone;
                      if (line.skipVoice === null) delete updated.skipVoice;
                      else updated.skipVoice = line.skipVoice;
                      return updated;
                    }),
                  },
                }));
              }}
            />
          </div>
          {project.script.people.map((person) => {
            const voice = person.voice ?? (person.isMe ? 'Ashley' : 'Dennis');
            const selectedVoice = voiceOptions.some((option) => option.id === voice)
              ? voice
              : person.isMe
                ? 'Ashley'
                : 'Dennis';
            const speed = person.voiceSpeed ?? 1;
            return (
              <div key={person.id} className="flex flex-col gap-2 rounded-[6px] bg-[#1C1C1F] p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[12px] font-medium text-[#F2F2F3]">
                    {person.name} {person.isMe ? '(Me)' : ''}
                  </span>
                  <IconButton
                    label={`Preview ${person.name}'s voice`}
                    disabled={sampleLoadingId === person.id}
                    onClick={() =>
                      void playVoiceSample(person.id, person.name, selectedVoice, speed, person.voiceStyle ?? '')
                    }
                    className="h-[22px] w-[22px]"
                  >
                    <Play size={11} weight="fill" />
                  </IconButton>
                </div>

                <Select
                  value={selectedVoice}
                  onChange={(val) => updatePerson(person.id, { voice: val })}
                  ariaLabel={`Voice for ${person.name}`}
                  triggerClassName="h-[26px] rounded-[4px] bg-[#141416] text-[11.5px]"
                  options={voiceOptions.map((opt) => ({
                    value: opt.id,
                    label: opt.label,
                    description: opt.note,
                  }))}
                />

                <label className="flex flex-col gap-1 text-[10.5px]">
                  <span className="text-[#8E8E93]">Default tone</span>
                  <input
                    type="text"
                    maxLength={240}
                    value={person.voiceStyle ?? ''}
                    onChange={(e) => updatePerson(person.id, { voiceStyle: e.target.value })}
                    placeholder="e.g. warm, calm, reassuring"
                    className="h-[26px] w-full rounded-[4px] bg-[#141416] px-2 text-[10.5px] text-[#F2F2F3] placeholder-[#55555A] focus:outline-none focus:ring-1 focus:ring-[#3A3A41]"
                  />
                </label>

                <label className="flex items-center justify-between gap-2 text-[10.5px]">
                  <span className="text-[#8E8E93]">Pace</span>
                  <input
                    type="range"
                    min={0.7}
                    max={1.4}
                    step={0.05}
                    value={speed}
                    onChange={(e) => updatePerson(person.id, { voiceSpeed: Number(e.target.value) })}
                    className="h-1 flex-1 cursor-pointer appearance-none rounded-full bg-[#2C2C31] accent-white"
                  />
                  <span className="w-[32px] text-right tabular-nums text-[#F2F2F3]">
                    {speed.toFixed(2)}×
                  </span>
                </label>
              </div>
            );
          })}
            {voiceLoadError && (
              <p className="rounded-[6px] bg-[rgba(200,75,75,0.12)] px-2.5 py-2 text-[10.5px] leading-snug text-[#E88A8A]">
                {voiceLoadError}
              </p>
            )}
            <p className="text-[10px] text-[#8E8E93]">
              Inworld TTS-2 · Describe delivery in natural language; tone is an acting direction.
            </p>
        </section>

        <div className="h-[1px] bg-[#232327]" />

        {/* Generation options & batch trigger */}
        <section className="flex flex-col gap-2.5">
          <label className="flex cursor-pointer items-center justify-between gap-2">
            <span className="text-[12px] text-[#8E8E93]">Skip emojis when speaking</span>
            <button
              type="button"
              role="switch"
              aria-checked={skipEmoji}
              onClick={() =>
                updateSettings(
                  skipEmoji ? 'Speak emojis' : 'Skip emojis when speaking',
                  { skipEmojiInVoice: !skipEmoji }
                )
              }
              className={`relative h-[18px] w-[32px] shrink-0 rounded-full transition-colors duration-[120ms] ${
                skipEmoji ? 'bg-[#FFFFFF]' : 'bg-[#2C2C31]'
              }`}
            >
              <span
                className={`absolute top-[2px] h-[14px] w-[14px] rounded-full transition-transform duration-[120ms] ${
                  skipEmoji ? 'left-[16px] bg-[#0B0B0C]' : 'left-[2px] bg-[#8E8E93]'
                }`}
              />
            </button>
          </label>

          <label className="flex items-center justify-between gap-2">
            <span className="text-[12px] text-[#8E8E93]">Pause after line (s)</span>
            <input
              type="number"
              min={0}
              max={5}
              step={0.05}
              value={project.settings.voiceGapSec}
              onChange={(e) =>
                updateSettings('Adjust voice pause gap', {
                  voiceGapSec: Math.max(0, Math.min(5, Number(e.target.value) || 0)),
                })
              }
              className="h-[26px] w-[68px] rounded-[4px] bg-[#1C1C1F] px-2 text-right tabular-nums text-[11px] text-[#F2F2F3] focus:outline-none"
            />
          </label>

          {batchRunning ? (
            <div className="flex flex-col gap-2">
              <div className="h-[4px] w-full overflow-hidden rounded-full bg-[#232327]">
                <div
                  className="h-full bg-white transition-all duration-150"
                  style={{ width: `${batchTotal > 0 ? Math.round((batchDone / batchTotal) * 100) : 0}%` }}
                />
              </div>
              <div className="flex items-center justify-between">
                <span className="tabular-nums text-[11px] text-[#8E8E93]">
                  Generating {batchDone} / {batchTotal}
                </span>
                <Button
                  variant="secondary"
                  onClick={() => abortRef.current?.abort()}
                >
                  <Stop size={11} weight="fill" />
                  Stop
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-1.5">
              <Button
                variant="primary"
                className="flex-1"
                disabled={textItems.length === 0}
                onClick={handleGenerateAllClick}
              >
                <Waveform size={13} />
                Generate all ({textItems.length})
              </Button>
              {Object.keys(project.timeline.voiceClips).length > 0 && (
                <IconButton
                  label="Realign voices to messages"
                  onClick={() => {
                    realignVoices();
                    showToast('Voices aligned to message timing.');
                  }}
                >
                  <ArrowClockwise size={13} />
                </IconButton>
              )}
            </div>
          )}
        </section>

        <div className="h-[1px] bg-[#232327]" />

        {/* Per-line list */}
        <section className="flex flex-col gap-2 pb-2">
          <div className="sticky -top-3 z-10 flex items-center justify-between bg-[#141416] py-1.5">
            <h3 className="text-[11px] font-medium text-[#8E8E93]">Lines</h3>
            {textItems.length > 0 && (
              <span className="tabular-nums text-[10.5px] text-[#55555A]">
                {Object.keys(project.timeline.voiceClips).length} / {textItems.length}
              </span>
            )}
          </div>
          {textItems.length === 0 ? (
            <p className="text-[11px] text-[#55555A]">No text lines.</p>
          ) : (
            textItems.map((item) => {
              if (item.kind !== 'text') return null;
              const person = project.script.people.find((p) => p.id === item.from);
              const meta = project.timeline.voiceClips[item.id];
              const status = statusByItem[item.id] ?? 'idle';
              const errMsg = errorByItem[item.id];
              const cfg = getEffectiveVoiceConfig(project.script, item.id);
              const cleanText = cfg
                ? skipEmoji
                  ? stripEmojisForSpeech(cfg.text)
                  : cfg.text.trim()
                : '';
              const currentHash = cfg
                ? computeVoiceHash(cleanText, cfg.voice, cfg.speed, skipEmoji, cfg.tone)
                : '';
              const isFresh = Boolean(
                meta && (meta.source === 'upload' || meta.hash === currentHash)
              );
              const isGenerating = status === 'generating';

              return (
                <motion.div
                  key={item.id}
                  layout="position"
                  initial={false}
                  animate={{
                    backgroundColor: isFresh
                      ? '#172019'
                      : isGenerating
                      ? '#202026'
                      : '#1C1C1F',
                    scale: 1,
                  }}
                  transition={{ duration: 0.22, ease: UI_EASE }}
                  onClick={() => selectItem(item.id)}
                  className="relative flex flex-col gap-1.5 overflow-hidden rounded-[6px] p-2 transition-colors hover:brightness-110"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-[10.5px] text-[#8E8E93]">
                        <span className="truncate">{person?.name ?? item.from}</span>
                        {meta && (
                          <span className="tabular-nums text-[#8E8E93]">
                            {meta.durationSec.toFixed(1)}s
                          </span>
                        )}
                        <AnimatePresence mode="wait">
                          {isGenerating ? (
                            <motion.span
                              key="gen"
                              initial={{ opacity: 0, scale: 0.85 }}
                              animate={{ opacity: 1, scale: 1 }}
                              exit={{ opacity: 0, scale: 0.85 }}
                              transition={{ duration: 0.15, ease: UI_EASE }}
                              className="h-1.5 w-1.5 animate-pulse rounded-full bg-white"
                            />
                          ) : isFresh ? (
                            <motion.span
                              key={`ok_${meta?.updatedAt ?? ''}`}
                              initial={{ opacity: 0, scale: 0.35 }}
                              animate={{ opacity: 1, scale: 1 }}
                              exit={{ opacity: 0, scale: 0.5 }}
                              transition={{ type: 'spring', stiffness: 460, damping: 20 }}
                              className="inline-flex items-center"
                            >
                              <CheckCircle size={12} weight="fill" className="text-[#6BC17B]" />
                            </motion.span>
                          ) : status === 'error' ? (
                            <motion.span
                              key="err"
                              initial={{ opacity: 0, scale: 0.6 }}
                              animate={{ opacity: 1, scale: 1 }}
                              exit={{ opacity: 0 }}
                              className="inline-flex items-center"
                            >
                              <WarningCircle size={12} className="text-[#E06C6C]" />
                            </motion.span>
                          ) : null}
                        </AnimatePresence>
                      </div>
                      <p className="mt-0.5 truncate text-[11.5px] text-[#F2F2F3]">
                        {item.text || '(empty)'}
                      </p>
                      <label
                        className="flex flex-col gap-1 text-[10px]"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <span className="text-[#8E8E93]">Line tone</span>
                        <input
                          type="text"
                          maxLength={240}
                          value={item.voiceTone ?? ''}
                          onChange={(e) =>
                            updateScriptItem(item.id, (curr) => ({
                              ...curr,
                              voiceTone: e.target.value,
                            }))
                          }
                          placeholder={
                            person?.voiceStyle ? `Use character tone (${person.voiceStyle})` : 'Use character default tone'
                          }
                          aria-label={`Tone for ${person?.name ?? item.from}`}
                          className="h-[24px] w-full rounded-[4px] bg-[#141416] px-2 text-[10px] text-[#F2F2F3] placeholder-[#55555A] focus:outline-none focus:ring-1 focus:ring-[#3A3A41]"
                        />
                      </label>
                    </div>
                  </div>

                  {errMsg && <p className="text-[10.5px] text-[#E06C6C]">{errMsg}</p>}

                  {isGenerating && (
                    <motion.div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-white/15"
                    >
                      <motion.div
                        className="h-full w-1/3 bg-white"
                        initial={{ x: '-100%' }}
                        animate={{ x: '300%' }}
                        transition={{ duration: 0.9, repeat: Infinity, ease: 'easeInOut' }}
                      />
                    </motion.div>
                  )}

                  <div className="flex items-center justify-between gap-1">
                    <div className="flex items-center gap-0.5">
                      {meta && (
                        <IconButton
                          label="Play voice clip"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handlePlayExisting(item.id);
                          }}
                          className="h-[22px] w-[22px]"
                        >
                          <Play size={11} weight="fill" />
                        </IconButton>
                      )}
                      <IconButton
                        label={meta ? 'Regenerate line' : 'Generate line'}
                        disabled={status === 'generating' || Boolean(item.skipVoice)}
                        onClick={(e) => {
                          e.stopPropagation();
                          void generateSingleLine(item.id, true);
                        }}
                        className="h-[22px] w-[22px]"
                      >
                        <ArrowClockwise
                          size={11}
                          className={status === 'generating' ? 'animate-spin' : ''}
                        />
                      </IconButton>

                      <input
                        ref={(el) => {
                          uploadInputRefs.current[item.id] = el;
                        }}
                        type="file"
                        accept="audio/*"
                        className="hidden"
                        onChange={(e) => {
                          void handleUploadCustomVoice(item.id, e.target.files?.[0]);
                          e.target.value = '';
                        }}
                      />
                      <IconButton
                        label="Upload custom audio for line"
                        onClick={(e) => {
                          e.stopPropagation();
                          uploadInputRefs.current[item.id]?.click();
                        }}
                        className="h-[22px] w-[22px]"
                      >
                        <UploadSimple size={11} />
                      </IconButton>

                      {meta && (
                        <IconButton
                          label="Remove voice clip"
                          onClick={(e) => {
                            e.stopPropagation();
                            removeVoiceClip(item.id);
                          }}
                          className="h-[22px] w-[22px]"
                        >
                          <Trash size={11} />
                        </IconButton>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        updateScriptItem(item.id, (curr) => ({
                          ...curr,
                          skipVoice: !curr.skipVoice,
                        }));
                      }}
                      className={`h-[20px] rounded-[4px] px-1.5 text-[10px] font-medium transition-colors ${
                        item.skipVoice
                          ? 'bg-[#2E2E33] text-[#F2F2F3]'
                          : 'text-[#8E8E93] hover:text-[#F2F2F3]'
                      }`}
                    >
                      {item.skipVoice ? 'Skipped' : 'Skip'}
                    </button>
                  </div>
                </motion.div>
              );
            })
          )}
        </section>
      </div>

      {/* Confirm reuse vs regenerate when up-to-date voices already exist */}
      <Dialog
        open={regenPrompt !== null}
        title="Voice lines already generated"
        onClose={() => setRegenPrompt(null)}
        widthClass="max-w-[420px]"
      >
        {regenPrompt && (
          <div className="flex flex-col gap-4">
            <p className="text-[12px] text-[#8E8E93]">
              <span className="tabular-nums text-[#F2F2F3]">{regenPrompt.freshCount}</span> /{' '}
              <span className="tabular-nums text-[#F2F2F3]">{regenPrompt.eligibleCount}</span> lines
              ready. Voices will be realigned either way.
            </p>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button variant="ghost" onClick={() => setRegenPrompt(null)}>
                Cancel
              </Button>
              <Button variant="secondary" onClick={() => void runBatch(true)}>
                Regenerate all ({regenPrompt.eligibleCount})
              </Button>
              <Button variant="primary" onClick={() => void runBatch(false)}>
                {regenPrompt.missingCount > 0
                  ? `Only missing (${regenPrompt.missingCount})`
                  : 'Align existing'}
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}
