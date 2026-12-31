import { useEffect, useRef, useState } from 'react';
import { soundEngine } from '../../lib/audioEngine.ts';
import { mediaRepository } from '../../lib/mediaStore.ts';
import { useAuthStore } from '../../store/authStore.ts';
import { useMediaStore } from '../../store/mediaStore.ts';

interface WaveformCanvasProps {
  mediaId: string | null;
  sourceOffset: number;
  sourceDuration: number;
  duration: number;
  loop: boolean;
  selected: boolean;
}

export function WaveformCanvas({
  mediaId,
  sourceOffset,
  sourceDuration,
  duration,
  loop,
  selected,
}: WaveformCanvasProps) {
  const user = useAuthStore((s) => s.user);
  const mediaItems = useMediaStore((s) => s.items);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [peaks, setPeaks] = useState<number[] | null>(() =>
    mediaId ? soundEngine.getCachedPeaks(mediaId) : null
  );

  useEffect(() => {
    if (!mediaId || !user) {
      setPeaks(null);
      return;
    }
    const cached = soundEngine.getCachedPeaks(mediaId);
    if (cached) {
      setPeaks(cached);
      return;
    }
    const item = mediaItems.find((m) => m.id === mediaId);
    if (!item) return;

    let cancelled = false;
    void mediaRepository.resolvePlaybackUrl(user.mode, item).then(async (url) => {
      if (cancelled || !url) return;
      const result = await soundEngine.loadMediaAudio(mediaId, url, 320);
      if (!cancelled && result) {
        setPeaks(result.peaks);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [mediaId, user?.mode, mediaItems]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !peaks || peaks.length === 0) return;

    const parent = canvas.parentElement;
    const width = Math.max(16, Math.round(parent?.clientWidth ?? 120));
    const height = Math.max(16, Math.round(parent?.clientHeight ?? 24));
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const safeSourceDur = Math.max(0.1, sourceDuration);
    const midY = height / 2;
    const barGap = 2;
    const barWidth = 1.5;
    const stepPx = barWidth + barGap;
    const barCount = Math.max(1, Math.floor(width / stepPx));

    ctx.fillStyle = selected ? 'rgba(11, 11, 12, 0.36)' : 'rgba(242, 242, 243, 0.32)';

    for (let i = 0; i < barCount; i++) {
      const t = sourceOffset + (i / barCount) * duration;
      const srcT = loop ? t % safeSourceDur : t;
      if (srcT < 0 || srcT > safeSourceDur) continue;
      const idx = Math.min(peaks.length - 1, Math.max(0, Math.floor((srcT / safeSourceDur) * peaks.length)));
      const amp = Math.max(0.08, peaks[idx]);
      const barH = Math.max(2, amp * (height - 6));
      ctx.fillRect(i * stepPx, midY - barH / 2, barWidth, barH);
    }
  }, [peaks, sourceOffset, sourceDuration, duration, loop, selected]);

  if (!peaks || peaks.length === 0) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full"
    />
  );
}
