import { useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, WarningCircle } from '@phosphor-icons/react';
import { apiUrl } from '../../lib/paths.ts';
import {
  disconnectTikTok,
  getTikTokConfig,
  getTikTokCreatorInfo,
  getTikTokMusic,
  getTikTokPostStatus,
  getTikTokStatus,
  initializeTikTokPost,
  uploadTikTokChunk,
  type TikTokCreatorInfo,
  type TikTokMusicTrack,
} from '../../lib/tiktokApi.ts';
import { useToastStore } from '../../store/toastStore.ts';
import type { ExportResult } from '../../engine/exportController.ts';
import { Button } from '../ui/Button.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { Select, type SelectOption } from '../ui/Select.tsx';

type PostPhase = 'ready' | 'uploading' | 'processing' | 'complete' | 'pending' | 'error';

const GENRE_OPTIONS: SelectOption[] = [
  { value: 'ALL', label: 'All genres' },
  { value: 'POP', label: 'Pop' },
  { value: 'HIP_HOP/RAP', label: 'Hip hop / rap' },
  { value: 'EDM', label: 'EDM' },
  { value: 'ELECTRONIC', label: 'Electronic' },
  { value: 'R&B/SOUL', label: 'R&B / soul' },
  { value: 'ROCK', label: 'Rock' },
  { value: 'LO-FI', label: 'Lo-fi' },
];

function getBrowserCountryCode(): string {
  const locale = navigator.language;
  const region = locale.split('-')[1]?.toUpperCase();
  return region && /^[A-Z]{2}$/u.test(region) ? region : 'US';
}

function Toggle({
  label,
  checked,
  disabled = false,
  onChange,
}: {
  label: React.ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: () => void;
}) {
  return (
    <label
      className={`flex items-start gap-2 text-[11px] leading-4 ${
        disabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer'
      }`}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={onChange}
        className="mt-0.5 accent-white"
      />
      <span className="text-[#C7C7CC]">{label}</span>
    </label>
  );
}

export function TikTokPostDialog({
  open,
  onClose,
  projectTitle,
  result,
}: {
  open: boolean;
  onClose: () => void;
  projectTitle: string;
  result: ExportResult;
}) {
  const showToast = useToastStore((s) => s.show);
  const [creatorInfo, setCreatorInfo] = useState<TikTokCreatorInfo | null>(null);
  const [setupConfigured, setSetupConfigured] = useState<boolean | null>(null);
  const [connected, setConnected] = useState(false);
  const [loadingCreator, setLoadingCreator] = useState(false);
  const [creatorError, setCreatorError] = useState<string | null>(null);
  const [tracks, setTracks] = useState<TikTokMusicTrack[]>([]);
  const [loadingTracks, setLoadingTracks] = useState(false);
  const [musicError, setMusicError] = useState<string | null>(null);
  const [countryCode, setCountryCode] = useState(getBrowserCountryCode);
  const [genre, setGenre] = useState('ALL');
  const [search, setSearch] = useState('');
  const [selectedTrack, setSelectedTrack] = useState<TikTokMusicTrack | null>(null);
  const [playingTrackId, setPlayingTrackId] = useState<string | null>(null);
  const [title, setTitle] = useState(projectTitle);
  const [privacyLevel, setPrivacyLevel] = useState('');
  const [allowComment, setAllowComment] = useState(false);
  const [allowDuet, setAllowDuet] = useState(false);
  const [allowStitch, setAllowStitch] = useState(false);
  const [commercialContent, setCommercialContent] = useState(false);
  const [promoteOwnBrand, setPromoteOwnBrand] = useState(false);
  const [brandedContent, setBrandedContent] = useState(false);
  const [isAigc, setIsAigc] = useState(false);
  const [consent, setConsent] = useState(false);
  const [phase, setPhase] = useState<PostPhase>('ready');
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [progress, setProgress] = useState(0);
  const [publishId, setPublishId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const oauthPopupRef = useRef<Window | null>(null);

  const busy = phase === 'uploading' || phase === 'processing';
  const filteredTracks = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return tracks;
    return tracks.filter(
      (track) =>
        track.title.toLowerCase().includes(query) ||
        track.artist.toLowerCase().includes(query)
    );
  }, [search, tracks]);

  const loadCreatorInfo = async (): Promise<boolean> => {
    setLoadingCreator(true);
    setCreatorError(null);
    try {
      const { configured } = await getTikTokConfig();
      setSetupConfigured(configured);
      if (!configured) {
        setConnected(false);
        setCreatorError('Add TikTok developer credentials to the server before connecting.');
        return false;
      }
      const status = await getTikTokStatus();
      setConnected(status.connected);
      if (!status.connected) {
        setCreatorError('Connect your TikTok account to choose post settings.');
        return false;
      }
      const { creatorInfo: info } = await getTikTokCreatorInfo();
      setCreatorInfo(info);
      return true;
    } catch (error) {
      setCreatorError(
        error instanceof Error ? error.message : 'Could not load TikTok account settings.'
      );
      return false;
    } finally {
      setLoadingCreator(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    let active = true;
    setCreatorInfo(null);
    setCreatorError(null);
    setTracks([]);
    setMusicError(null);
    setSelectedTrack(null);
    setPlayingTrackId(null);
    setTitle(projectTitle);
    setPrivacyLevel('');
    setAllowComment(false);
    setAllowDuet(false);
    setAllowStitch(false);
    setCommercialContent(false);
    setPromoteOwnBrand(false);
    setBrandedContent(false);
    setIsAigc(false);
    setConsent(false);
    setPhase('ready');
    setProgress(0);
    setPublishId(null);
    setErrorMessage(null);

    setSetupConfigured(null);
    setConnected(false);
    void loadCreatorInfo().then((isConnected) => {
      if (active && isConnected) {
        void loadMusic(countryCode, genre, () => active);
      }
    });

    return () => {
      active = false;
      abortRef.current?.abort();
      audioRef.current?.pause();
      if (audioRef.current) audioRef.current.currentTime = 0;
    };
  }, [open, projectTitle]);

  useEffect(() => {
    if (!open) return;
    const handleOAuthMessage = (event: MessageEvent) => {
      if (
        event.origin !== window.location.origin ||
        event.source !== oauthPopupRef.current ||
        typeof event.data !== 'object' ||
        event.data === null ||
        event.data.type !== 'mvs-tiktok-oauth-result'
      ) {
        return;
      }
      oauthPopupRef.current = null;
      if (event.data.success === true) {
        showToast('TikTok account connected.');
        setCreatorInfo(null);
        void loadCreatorInfo().then((isConnected) => {
          if (isConnected) void loadMusic(countryCode, genre);
        });
      } else {
        const message =
          typeof event.data.error === 'string'
            ? event.data.error
            : 'TikTok account connection failed.';
        setCreatorError(message);
        setErrorMessage(message);
      }
    };
    window.addEventListener('message', handleOAuthMessage);
    return () => window.removeEventListener('message', handleOAuthMessage);
  }, [open, countryCode, genre]);

  useEffect(() => {
    if (!open) return;
    const url = URL.createObjectURL(result.blob);
    setVideoUrl(url);
    return () => {
      URL.revokeObjectURL(url);
      setVideoUrl(null);
    };
  }, [open, result.blob]);

  async function loadMusic(
    country: string,
    selectedGenre: string,
    isActive: () => boolean = () => true
  ): Promise<void> {
    setLoadingTracks(true);
    setMusicError(null);
    try {
      const response = await getTikTokMusic(country, selectedGenre);
      if (isActive()) {
        setTracks(response.tracks);
        setSelectedTrack((current) =>
          current && response.tracks.some((track) => track.id === current.id) ? current : null
        );
      }
    } catch (error) {
      if (isActive()) {
        setMusicError(error instanceof Error ? error.message : 'Could not load TikTok sounds.');
      }
    } finally {
      if (isActive()) setLoadingTracks(false);
    }
  }

  const playTrackPreview = async (track: TikTokMusicTrack) => {
    const audio = audioRef.current;
    if (!audio) return;
    if (playingTrackId === track.id) {
      audio.pause();
      setPlayingTrackId(null);
      return;
    }
    audio.src = track.previewUrl;
    try {
      await audio.play();
      setPlayingTrackId(track.id);
    } catch {
      setErrorMessage('Could not play this TikTok sound preview.');
    }
  };

  const connectTikTok = () => {
    const popup = window.open(
      apiUrl('/api/tiktok/connect'),
      'mvs-tiktok-oauth',
      'popup,width=520,height=720'
    );
    if (!popup) {
      setCreatorError('Allow pop-ups for this site to connect your TikTok account.');
      return;
    }
    oauthPopupRef.current = popup;
    popup.focus();
  };

  const handleDisconnect = async () => {
    try {
      await disconnectTikTok();
      setCreatorInfo(null);
      setConnected(false);
      setTracks([]);
      setSelectedTrack(null);
      setCreatorError('TikTok account disconnected.');
      showToast('TikTok account disconnected.');
    } catch (error) {
      setCreatorError(error instanceof Error ? error.message : 'Could not disconnect TikTok.');
    }
  };

  const refreshPostStatus = async (id: string) => {
    const status = await getTikTokPostStatus(id);
    if (status.status === 'PUBLISH_COMPLETE') {
      setPhase('complete');
      setProgress(100);
      return true;
    }
    if (status.status === 'FAILED') {
      throw new Error(`TikTok could not publish this video: ${status.fail_reason || 'unknown reason'}.`);
    }
    return false;
  };

  const handlePublish = async () => {
    if (!creatorInfo || !privacyLevel || !consent || busy) return;
    setErrorMessage(null);
    const controller = new AbortController();
    abortRef.current = controller;
    setPhase('uploading');
    setProgress(0);

    try {
      const init = await initializeTikTokPost({
        title: title.trim(),
        privacyLevel,
        allowComment,
        allowDuet,
        allowStitch,
        consent: true,
        commercialContent,
        promoteOwnBrand: commercialContent && promoteOwnBrand,
        brandedContent: commercialContent && brandedContent,
        isAigc,
        ...(selectedTrack ? { musicSoundId: selectedTrack.id } : {}),
        videoSize: result.blob.size,
        durationSec: result.durationSec,
      }, controller.signal);
      setPublishId(init.publishId);

      for (let index = 0; index < init.totalChunkCount; index++) {
        if (controller.signal.aborted) throw new DOMException('Upload cancelled.', 'AbortError');
        const start = index * init.chunkSize;
        const end =
          index === init.totalChunkCount - 1
            ? result.blob.size
            : Math.min(result.blob.size, start + init.chunkSize);
        const chunk = result.blob.slice(start, end, 'video/mp4');
        const range = `bytes ${start}-${end - 1}/${result.blob.size}`;
        const uploaded = await uploadTikTokChunk(
          init.publishId,
          chunk,
          range,
          controller.signal
        );
        setProgress(Math.round((uploaded.uploadedBytes / uploaded.totalBytes) * 100));
      }

      setPhase('processing');
      for (let attempt = 0; attempt < 24; attempt++) {
        if (controller.signal.aborted) throw new DOMException('Upload cancelled.', 'AbortError');
        if (await refreshPostStatus(init.publishId)) return;
        await new Promise((resolve) => window.setTimeout(resolve, 5000));
      }
      setPhase('pending');
      setErrorMessage('TikTok is still processing this post. Check its status again in a moment.');
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        setPhase('ready');
        setErrorMessage('Upload cancelled. Start a new post to retry.');
      } else {
        setPhase('error');
        setErrorMessage(error instanceof Error ? error.message : 'TikTok publishing failed.');
      }
    } finally {
      abortRef.current = null;
    }
  };

  const handleCheckStatus = async () => {
    if (!publishId) return;
    setCheckingStatus(true);
    setErrorMessage(null);
    try {
      if (!(await refreshPostStatus(publishId))) {
        setPhase('pending');
        setErrorMessage('TikTok is still processing this post.');
      }
    } catch (error) {
      setPhase('error');
      setErrorMessage(error instanceof Error ? error.message : 'Could not check post status.');
    } finally {
      setCheckingStatus(false);
    }
  };

  const creatorCannotPost = creatorInfo?.creator_can_post === false;
  const durationExceeded =
    Boolean(creatorInfo) && result.durationSec > (creatorInfo?.max_video_post_duration_sec ?? 0);
  const missingBrandDisclosure =
    commercialContent && !promoteOwnBrand && !brandedContent;
  const brandedPrivacyInvalid =
    brandedContent &&
    !['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS'].includes(privacyLevel);
  const canPublish = Boolean(
    creatorInfo &&
      !loadingCreator &&
      !creatorCannotPost &&
      !durationExceeded &&
      privacyLevel &&
      consent &&
      !missingBrandDisclosure &&
      !brandedPrivacyInvalid &&
      !busy
  );
  const privacyOptions: SelectOption[] = (creatorInfo?.privacy_level_options ?? []).map(
    (value) => ({
      value,
      label: value
        .replaceAll('_', ' ')
        .toLowerCase()
        .replace(/\b\w/gu, (letter) => letter.toUpperCase()),
      disabled:
        brandedContent &&
        !['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS'].includes(value),
    })
  );

  return (
    <Dialog
      open={open}
      title="Post to TikTok"
      onClose={() => {
        if (!busy) onClose();
      }}
      widthClass="max-w-[520px]"
      closeOnEscape={!busy}
      closeOnBackdrop={!busy}
    >
      <div className="max-h-[min(78vh,720px)] overflow-y-auto">
        <div className="flex flex-col gap-4">
          <div className="rounded-[8px] bg-[#101012] p-2.5 ring-1 ring-[#29292E]">
            <p className="mb-2 text-[10px] font-medium uppercase tracking-wide text-[#8E8E93]">
              Video preview
            </p>
            {videoUrl && (
              <video
                src={videoUrl}
                controls
                playsInline
                className="mx-auto max-h-[220px] w-full rounded-[6px] bg-black object-contain"
              />
            )}
            <p className="mt-2 text-[10px] tabular-nums text-[#8E8E93]">
              {result.fileName} · {(result.blob.size / (1024 * 1024)).toFixed(1)} MB ·{' '}
              {result.durationSec.toFixed(1)} sec
            </p>
          </div>

          {(loadingCreator || creatorError || creatorInfo || setupConfigured !== null) && (
            <div className="rounded-[8px] bg-[#1C1C1F] px-3 py-2.5">
              {loadingCreator && (
                <p className="text-[11px] text-[#8E8E93]">Loading TikTok account settings…</p>
              )}
              {setupConfigured === false && (
                <div className="flex flex-col gap-1.5">
                  <p className="text-[11px] font-medium text-[#F2F2F3]">
                    TikTok posting needs server setup
                  </p>
                  <p className="text-[10px] leading-4 text-[#A4A4AB]">
                    Add the TikTok app credentials and HTTPS callback URL to the server environment,
                    then restart it. See the TikTok setup section in README.
                  </p>
                </div>
              )}
              {creatorError && (
                <p className="text-[11px] leading-4 text-[#E88A8A]">{creatorError}</p>
              )}
              {setupConfigured && !loadingCreator && !creatorInfo && (
                <div className="mt-2">
                  <Button className="h-[30px]" onClick={connectTikTok}>
                    {connected ? 'Reconnect TikTok' : 'Connect TikTok'}
                  </Button>
                </div>
              )}
              {creatorInfo && (
                <div className="flex items-center gap-2">
                  {creatorInfo.creator_avatar_url && (
                    <img
                      src={creatorInfo.creator_avatar_url}
                      alt=""
                      className="h-7 w-7 rounded-full object-cover"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[11px] font-medium text-[#F2F2F3]">
                      {creatorInfo.creator_nickname}
                    </p>
                    {creatorInfo.creator_username && (
                      <p className="text-[10px] text-[#8E8E93]">
                        @{creatorInfo.creator_username}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDisconnect()}
                    disabled={busy || phase === 'complete'}
                    className="text-[9.5px] text-[#8E8E93] underline-offset-2 hover:text-white hover:underline disabled:opacity-40"
                  >
                    Disconnect
                  </button>
                </div>
              )}
            </div>
          )}

          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium text-[#8E8E93]">Caption</span>
            <textarea
              value={title}
              maxLength={2200}
              rows={3}
              disabled={busy || phase === 'complete'}
              onChange={(event) => setTitle(event.target.value)}
              className="resize-y rounded-[7px] bg-[#1C1C1F] px-2.5 py-2 text-[11px] leading-4 text-[#F2F2F3] outline-none ring-1 ring-transparent focus:ring-[#3A3A41] disabled:opacity-50"
            />
            <span className="text-right text-[9px] tabular-nums text-[#77777F]">
              {title.length}/2200
            </span>
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px] font-medium text-[#8E8E93]">Visibility</span>
              <Select
                value={privacyLevel}
                options={privacyOptions}
                placeholder="Choose visibility"
                onChange={setPrivacyLevel}
                disabled={!creatorInfo || busy || phase === 'complete'}
                ariaLabel="TikTok video visibility"
                triggerClassName="h-[32px]"
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px] font-medium text-[#8E8E93]">Country / region</span>
              <div className="flex gap-1.5">
                <input
                  value={countryCode}
                  maxLength={2}
                  disabled={busy || phase === 'complete'}
                  onChange={(event) =>
                    setCountryCode(event.target.value.replace(/[^a-z]/giu, '').toUpperCase())
                  }
                  className="h-[32px] w-14 rounded-[6px] bg-[#1C1C1F] px-2 text-center text-[11px] text-[#F2F2F3] outline-none ring-1 ring-transparent focus:ring-[#3A3A41]"
                  aria-label="Music country code"
                />
                <Button
                  className="h-[32px] flex-1"
                  disabled={countryCode.length !== 2 || loadingTracks || busy || phase === 'complete'}
                  onClick={() => void loadMusic(countryCode, genre)}
                >
                  Load sounds
                </Button>
              </div>
            </label>
          </div>

          <section className="flex flex-col gap-2 rounded-[8px] bg-[#1C1C1F] p-2.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-[11px] font-medium text-[#F2F2F3]">TikTok Commercial Music Library</h3>
                <p className="mt-0.5 text-[10px] text-[#8E8E93]">
                  Choose an approved sound, then preview it before posting.
                </p>
              </div>
              <Select
                value={genre}
                options={GENRE_OPTIONS}
                onChange={(value) => {
                  setGenre(value);
                  void loadMusic(countryCode, value);
                }}
                disabled={loadingTracks || busy || phase === 'complete'}
                ariaLabel="Music genre"
                menuMinWidth={150}
                triggerClassName="h-[30px] w-[112px] text-[10px]"
              />
            </div>
            <input
              type="search"
              value={search}
              disabled={busy || phase === 'complete'}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search track or artist"
              aria-label="Search TikTok sounds"
              className="h-[30px] rounded-[6px] bg-[#141416] px-2 text-[10.5px] text-[#F2F2F3] outline-none ring-1 ring-transparent placeholder:text-[#696970] focus:ring-[#3A3A41]"
            />
            <div className="max-h-[150px] overflow-y-auto rounded-[6px] bg-[#141416]">
              {loadingTracks && (
                <p className="p-2 text-[10px] text-[#8E8E93]">Loading sounds…</p>
              )}
              {!loadingTracks && musicError && (
                <p className="p-2 text-[10px] leading-4 text-[#E88A8A]">{musicError}</p>
              )}
              {!loadingTracks && !musicError && filteredTracks.length === 0 && (
                <p className="p-2 text-[10px] text-[#8E8E93]">
                  No matching sounds. You can still post without a catalog track.
                </p>
              )}
              {filteredTracks.map((track) => (
                <div
                  key={track.id}
                  className={`flex items-center gap-2 border-b border-[#242428] px-2 py-1.5 last:border-0 ${
                    selectedTrack?.id === track.id ? 'bg-[#242428]' : ''
                  }`}
                >
                  <button
                    type="button"
                    disabled={busy || phase === 'complete'}
                    onClick={() => setSelectedTrack((current) => current?.id === track.id ? null : track)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    {track.thumbnailUrl ? (
                      <img
                        src={track.thumbnailUrl}
                        alt=""
                        className="h-8 w-8 shrink-0 rounded-[4px] object-cover"
                      />
                    ) : (
                      <span className="h-8 w-8 shrink-0 rounded-[4px] bg-[#29292E]" />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[10.5px] font-medium text-[#E8E8EB]">
                        {track.title}
                      </span>
                      <span className="block truncate text-[9.5px] text-[#8E8E93]">
                        {track.artist} · {track.clipType} · {track.durationSec}s
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={`${playingTrackId === track.id ? 'Pause' : 'Preview'} ${track.title}`}
                    disabled={busy || phase === 'complete'}
                    onClick={() => void playTrackPreview(track)}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[#C7C7CC] hover:bg-[#29292E] disabled:opacity-40"
                  >
                    {playingTrackId === track.id ? <Pause size={13} /> : <Play size={13} />}
                  </button>
                </div>
              ))}
            </div>
            {selectedTrack && (
              <div className="flex items-center justify-between text-[10px] text-[#B9B9C0]">
                <span className="truncate">
                  Selected: {selectedTrack.title} · {selectedTrack.clipType}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedTrack(null)}
                  disabled={busy || phase === 'complete'}
                  className="ml-2 shrink-0 text-[#8E8E93] hover:text-white"
                >
                  Remove
                </button>
              </div>
            )}
            <audio
              ref={audioRef}
              hidden
              onEnded={() => setPlayingTrackId(null)}
              onPause={() => setPlayingTrackId(null)}
            />
          </section>

          <section className="flex flex-col gap-2 rounded-[8px] bg-[#1C1C1F] p-2.5">
            <h3 className="text-[11px] font-medium text-[#F2F2F3]">Post settings</h3>
            <Toggle
              label="Allow comments"
              checked={allowComment}
              disabled={busy || phase === 'complete' || creatorInfo?.comment_disabled}
              onChange={() => setAllowComment((value) => !value)}
            />
            <Toggle
              label="Allow Duets"
              checked={allowDuet}
              disabled={busy || phase === 'complete' || creatorInfo?.duet_disabled}
              onChange={() => setAllowDuet((value) => !value)}
            />
            <Toggle
              label="Allow Stitch"
              checked={allowStitch}
              disabled={busy || phase === 'complete' || creatorInfo?.stitch_disabled}
              onChange={() => setAllowStitch((value) => !value)}
            />
            <div className="my-0.5 h-px bg-[#303035]" />
            <Toggle
              label="This content promotes a business, product, or service"
              checked={commercialContent}
              disabled={busy || phase === 'complete'}
              onChange={() => {
                setCommercialContent((value) => !value);
                setPromoteOwnBrand(false);
                setBrandedContent(false);
              }}
            />
            {commercialContent && (
              <div className="ml-5 flex flex-col gap-2 border-l border-[#38383E] pl-2.5">
                <Toggle
                  label={
                    <>
                      Your brand <span className="text-[#77777F]">(promoting yourself)</span>
                    </>
                  }
                  checked={promoteOwnBrand}
                  disabled={busy || phase === 'complete'}
                  onChange={() => setPromoteOwnBrand((value) => !value)}
                />
                <Toggle
                  label={
                    <>
                      Branded content <span className="text-[#77777F]">(promoting a third party)</span>
                    </>
                  }
                  checked={brandedContent}
                  disabled={
                    busy ||
                    phase === 'complete' ||
                    (privacyLevel !== '' &&
                      !['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS'].includes(privacyLevel))
                  }
                  onChange={() => setBrandedContent((value) => !value)}
                />
                {brandedContent && (
                  <p className="text-[9.5px] leading-4 text-[#D8D8DC]">
                    Your video will be labeled as paid partnership. Branded content cannot be private.
                  </p>
                )}
                {promoteOwnBrand && (
                  <p className="text-[9.5px] leading-4 text-[#D8D8DC]">
                    Your video will be labeled as promotional content.
                  </p>
                )}
                {missingBrandDisclosure && (
                  <p className="text-[9.5px] text-[#E8B66D]">
                    Choose Your brand, Branded content, or both to continue.
                  </p>
                )}
              </div>
            )}
            <Toggle
              label="This video contains AI-generated content"
              checked={isAigc}
              disabled={busy || phase === 'complete'}
              onChange={() => setIsAigc((value) => !value)}
            />
          </section>

          {durationExceeded && (
            <p className="flex items-start gap-1.5 text-[10.5px] leading-4 text-[#E88A8A]">
              <WarningCircle size={13} className="mt-0.5 shrink-0" />
              This account's maximum video length is {creatorInfo?.max_video_post_duration_sec}s.
            </p>
          )}
          {creatorCannotPost && (
            <p className="text-[10.5px] leading-4 text-[#E88A8A]">
              This TikTok account cannot publish right now. Try again later.
            </p>
          )}

          <div className="rounded-[7px] bg-[#141416] p-2.5 ring-1 ring-[#29292E]">
            <Toggle
              label={
                <>
                  By posting, I agree to TikTok&apos;s{' '}
                  {brandedContent && (
                    <>
                      <a
                        href="https://www.tiktok.com/legal/page/global/bc-policy/en"
                        target="_blank"
                        rel="noreferrer"
                        className="underline underline-offset-2"
                      >
                        Branded Content Policy
                      </a>{' '}
                      and{' '}
                    </>
                  )}
                  <a
                    href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en"
                    target="_blank"
                    rel="noreferrer"
                    className="underline underline-offset-2"
                  >
                    Music Usage Confirmation
                  </a>
                  .
                </>
              }
              checked={consent}
              disabled={busy || phase === 'complete'}
              onChange={() => setConsent((value) => !value)}
            />
          </div>

          {(phase === 'uploading' || phase === 'processing') && (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-[10px] text-[#A7A7AE]">
                <span>{phase === 'uploading' ? 'Uploading to TikTok' : 'TikTok is processing'}</span>
                <span className="tabular-nums">{phase === 'uploading' ? `${progress}%` : 'Checking status'}</span>
              </div>
              <div className="h-1 overflow-hidden rounded-full bg-[#29292E]">
                <div
                  className={`h-full bg-white transition-[width] duration-200 ${
                    phase === 'processing' ? 'w-full animate-pulse' : ''
                  }`}
                  style={phase === 'uploading' ? { width: `${progress}%` } : undefined}
                />
              </div>
            </div>
          )}

          {errorMessage && (
            <p
              role="alert"
              className={`flex items-start gap-1.5 text-[10.5px] leading-4 ${
                phase === 'error' ? 'text-[#E88A8A]' : 'text-[#E8B66D]'
              }`}
            >
              <WarningCircle size={13} className="mt-0.5 shrink-0" />
              <span>{errorMessage}</span>
            </p>
          )}
          {phase === 'complete' && (
            <p className="text-[11px] font-medium text-[#8DCE99]">
              Video published to TikTok.
            </p>
          )}

          <div className="flex justify-end gap-2 border-t border-[#29292E] pt-3">
            {phase === 'pending' && publishId && (
              <Button disabled={checkingStatus} onClick={() => void handleCheckStatus()}>
                {checkingStatus ? 'Checking…' : 'Check status'}
              </Button>
            )}
            {busy ? (
              <Button variant="destructive" onClick={() => abortRef.current?.abort()}>
                Cancel upload
              </Button>
            ) : (
              <Button variant="ghost" onClick={onClose}>
                {phase === 'complete' ? 'Done' : 'Cancel'}
              </Button>
            )}
            {phase !== 'complete' && phase !== 'pending' && !busy && (
              <Button variant="primary" disabled={!canPublish} onClick={() => void handlePublish()}>
                Post to TikTok
              </Button>
            )}
          </div>
        </div>
      </div>
    </Dialog>
  );
}
