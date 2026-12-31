import {
  APPLE_MESSAGES_THEME,
  type MessageTheme,
  type MessageThemePalette,
} from '../themes/appleMessages.ts';
import type { ProjectRecord, ReactionType, ScriptPerson } from '../types/project.ts';
import {
  compileTimeline,
  easeOutCubic,
  evaluateSpring,
  getTypingCharacterCount,
  type CompiledEvent,
  type CompiledTimeline,
} from './compiler.ts';
import { computeChatLayout, type RenderableMessageBlock } from './messagesLayout.ts';

export interface RenderFrameOptions {
  width?: number;
  height?: number;
  theme?: MessageTheme;
  backgroundSource?: CanvasImageSource | null;
  imageAssets?: Record<string, CanvasImageSource>;
  /** Pre-compiled timeline (optional — computed automatically when omitted). */
  compiled?: CompiledTimeline;
  /** When true, bypasses time-based hiding and renders the complete settled thread. */
  showAllSettled?: boolean;
  /** When false, suppresses delivery/read labels beneath outgoing messages. */
  showReceipts?: boolean;
  /** When true, leaves the canvas background transparent. */
  transparentBackground?: boolean;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawBubblePath(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  side: 'outgoing' | 'incoming',
  tailAmount: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  const t = Math.max(0, Math.min(1, tailAmount));

  if (t <= 0.004) {
    drawRoundedRectPath(ctx, x, y, w, h, radius);
    return;
  }

  const lerp = (a: number, b: number, f: number) => a + (b - a) * f;
  const startY = lerp(radius, 10, t);
  const p1d = radius * (1 - 0.7071); // 45° rounded-corner anchor
  const p2dx = radius * (1 - 0.309); // 72° rounded-corner anchor
  const p2dy = radius * (1 - 0.951);
  const endInset = lerp(radius, 16.5, t);

  ctx.beginPath();
  if (side === 'outgoing') {
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h - startY);
    // Segment 1: corner edge -> outer tail tip
    ctx.bezierCurveTo(
      x + w,
      y + h - lerp(radius * 0.6, 2, t),
      x + w + lerp(-radius * 0.04, 2.5, t),
      y + h + lerp(-radius * 0.42, 0.5, t),
      x + w + lerp(-p1d, 5.5, t),
      y + h + lerp(-p1d, 0.5, t)
    );
    // Segment 2: outer tip -> concave inner notch
    ctx.bezierCurveTo(
      x + w + lerp(-p1d - radius * 0.1, 1, t),
      y + h + lerp(-p1d + radius * 0.1, 1.5, t),
      x + w - lerp(p2dx - radius * 0.1, 4, t),
      y + h - lerp(p2dy + radius * 0.03, -0.5, t),
      x + w - lerp(p2dx, 7.5, t),
      y + h - lerp(p2dy, 2, t)
    );
    // Segment 3: inner notch -> bottom edge
    ctx.bezierCurveTo(
      x + w - lerp(p2dx + radius * 0.06, 10.5, t),
      y + h - lerp(p2dy - radius * 0.02, 0, t),
      x + w - lerp(radius * 0.8, 13.5, t),
      y + h,
      x + w - endInset,
      y + h
    );
    ctx.lineTo(x + radius, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
  } else {
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    ctx.lineTo(x + endInset, y + h);
    // Segment 1: bottom edge -> inner notch
    ctx.bezierCurveTo(
      x + lerp(radius * 0.8, 13.5, t),
      y + h,
      x + lerp(p2dx + radius * 0.06, 10.5, t),
      y + h - lerp(p2dy - radius * 0.02, 0, t),
      x + lerp(p2dx, 7.5, t),
      y + h - lerp(p2dy, 2, t)
    );
    // Segment 2: inner notch -> outer tip
    ctx.bezierCurveTo(
      x + lerp(p2dx - radius * 0.1, 4, t),
      y + h - lerp(p2dy + radius * 0.03, -0.5, t),
      x + lerp(p1d + radius * 0.1, -1, t),
      y + h + lerp(-p1d + radius * 0.1, 1.5, t),
      x - lerp(-p1d, 5.5, t),
      y + h + lerp(-p1d, 0.5, t)
    );
    // Segment 3: outer tip -> left edge
    ctx.bezierCurveTo(
      x - lerp(-radius * 0.04, 2.5, t),
      y + h + lerp(-radius * 0.42, 0.5, t),
      x,
      y + h - lerp(radius * 0.6, 2, t),
      x,
      y + h - startY
    );
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
  }
  ctx.closePath();
}

function getInitials(name: string): string {
  const cleaned = name.replace(/[^\p{L}\p{N}\s]/gu, '').trim();
  if (!cleaned) return '•';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return parts[0].slice(0, 2).toUpperCase();
}

function drawAvatarCircle(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  cx: number,
  cy: number,
  diameter: number,
  person: ScriptPerson | undefined,
  palette: MessageThemePalette,
  fontFamily: string
): void {
  const r = diameter / 2;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = palette.avatarFallbackBg;
  ctx.fill();

  const label = person ? getInitials(person.name) : '?';
  ctx.fillStyle = palette.avatarFallbackText;
  ctx.font = `500 ${Math.max(9, diameter * 0.38)}px ${fontFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, cx, cy + 0.5);
  ctx.restore();
}

function drawStatusBar(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  widthPt: number,
  timeText: string,
  batteryPct: number,
  palette: MessageThemePalette,
  fontFamily: string
): void {
  const y = 26;
  ctx.save();
  ctx.fillStyle = palette.statusBarText;
  ctx.font = `600 15.5px ${fontFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(timeText || '9:41', 54, y);

  const batteryW = 25;
  const batteryH = 12;
  const batteryX = widthPt - 28 - batteryW;
  const batteryY = y - batteryH / 2;

  ctx.strokeStyle = palette.batteryOutline;
  ctx.lineWidth = 1;
  drawRoundedRectPath(ctx, batteryX, batteryY, batteryW, batteryH, 3.2);
  ctx.stroke();

  ctx.fillStyle = palette.batteryOutline;
  ctx.beginPath();
  ctx.roundRect(batteryX + batteryW + 1.5, y - 2.2, 1.8, 4.4, 1);
  ctx.fill();

  const fillRatio = Math.max(0.08, Math.min(1, batteryPct / 100));
  const innerW = (batteryW - 4) * fillRatio;
  ctx.fillStyle = batteryPct <= 20 ? '#FF3B30' : palette.batteryFill;
  drawRoundedRectPath(ctx, batteryX + 2, batteryY + 2, innerW, batteryH - 4, 1.6);
  ctx.fill();

  const wifiX = batteryX - 15;
  const wifiY = y + 3.5;
  ctx.strokeStyle = palette.statusBarText;
  ctx.lineWidth = 1.6;
  ctx.lineCap = 'round';
  for (const r of [9, 6, 3]) {
    ctx.beginPath();
    ctx.arc(wifiX, wifiY, r, Math.PI * 1.24, Math.PI * 1.76);
    ctx.stroke();
  }
  ctx.fillStyle = palette.statusBarText;
  ctx.beginPath();
  ctx.arc(wifiX, wifiY - 0.3, 1.3, 0, Math.PI * 2);
  ctx.fill();

  const sigX = wifiX - 31;
  const barW = 3;
  const barGap = 1.7;
  const barHeights = [4.5, 6.8, 9.2, 11.4];
  for (let i = 0; i < 4; i++) {
    const bh = barHeights[i];
    ctx.fillStyle = palette.statusBarText;
    ctx.beginPath();
    ctx.roundRect(sigX + i * (barW + barGap), y + 5.7 - bh, barW, bh, 0.9);
    ctx.fill();
  }
  ctx.restore();
}

function drawHeader(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  project: ProjectRecord,
  theme: MessageTheme,
  palette: MessageThemePalette,
  includeStatusBar: boolean
): number {
  const { metrics } = theme;
  const isGroup = project.script.chat.type === 'group';
  const baseHeaderH = isGroup ? metrics.headerHeightGroupPt : metrics.headerHeightPt;
  const offsetTop = includeStatusBar ? 20 : 0;
  const headerH = baseHeaderH + offsetTop;
  const widthPt = metrics.screenWidthPt;

  ctx.save();
  ctx.fillStyle = palette.headerBg;
  ctx.fillRect(0, 0, widthPt, headerH);

  ctx.fillStyle = palette.headerBorder;
  ctx.fillRect(0, headerH - 0.5, widthPt, 0.5);

  if (includeStatusBar) {
    drawStatusBar(
      ctx,
      widthPt,
      project.settings.statusBarTime,
      project.settings.statusBarBattery,
      palette,
      metrics.fontFamily
    );
  }

  const navCenterY = offsetTop + 44;

  ctx.strokeStyle = palette.headerIcon;
  ctx.lineWidth = metrics.headerBackStrokePt;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(22, navCenterY - 9);
  ctx.lineTo(13, navCenterY);
  ctx.lineTo(22, navCenterY + 9);
  ctx.stroke();

  if (project.settings.unreadCount > 0) {
    const label = String(project.settings.unreadCount);
    ctx.font = `500 12px ${metrics.fontFamily}`;
    const pillW = Math.max(20, ctx.measureText(label).width + 11);
    const pillH = 20;
    const pillX = 27;
    const pillY = navCenterY - pillH / 2;
    ctx.fillStyle = palette.unreadBadgeBg;
    drawRoundedRectPath(ctx, pillX, pillY, pillW, pillH, pillH / 2);
    ctx.fill();
    ctx.fillStyle = palette.unreadBadgeText;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, pillX + pillW / 2, pillY + pillH / 2 + 0.5);
  }

  const ftX = widthPt - 34;
  ctx.strokeStyle = palette.headerIcon;
  ctx.lineWidth = 1.65;
  drawRoundedRectPath(ctx, ftX - 10, navCenterY - 6.5, 16, 13, 3);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(ftX + 6.5, navCenterY - 2.5);
  ctx.lineTo(ftX + 12.5, navCenterY - 6);
  ctx.lineTo(ftX + 12.5, navCenterY + 6);
  ctx.lineTo(ftX + 6.5, navCenterY + 2.5);
  ctx.closePath();
  ctx.stroke();

  const others = project.script.people.filter((p) => !p.isMe);
  const avatarCenterY = offsetTop + 36;
  const cx = widthPt / 2;

  if (isGroup && others.length >= 2) {
    const cluster = others.slice(0, 3);
    const offsets =
      cluster.length === 2
        ? [
            { x: -11, y: 1, d: 30 },
            { x: 11, y: -3, d: 28 },
          ]
        : [
            { x: 0, y: -7, d: 24 },
            { x: -13, y: 7, d: 22 },
            { x: 13, y: 7, d: 22 },
          ];
    cluster.forEach((person, i) => {
      const o = offsets[i];
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx + o.x, avatarCenterY + o.y, o.d / 2 + 1.5, 0, Math.PI * 2);
      ctx.fillStyle = palette.headerBg;
      ctx.fill();
      ctx.restore();
      drawAvatarCircle(ctx, cx + o.x, avatarCenterY + o.y, o.d, person, palette, metrics.fontFamily);
    });
  } else {
    const targetPerson = others[0] ?? project.script.people[0];
    drawAvatarCircle(
      ctx,
      cx,
      avatarCenterY,
      metrics.headerAvatarSizePt,
      targetPerson,
      palette,
      metrics.fontFamily
    );
  }

  const title =
    project.script.chat.title.trim() ||
    (isGroup ? `${others.length} People` : others[0]?.name || 'Messages');

  ctx.font = `400 ${metrics.headerTitleSizePt}px ${metrics.fontFamily}`;
  const titleW = ctx.measureText(title).width;
  const titleY = headerH - 14;
  ctx.fillStyle = palette.headerTitle;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, cx - 4, titleY);

  const chevX = cx + titleW / 2 + 2;
  ctx.strokeStyle = palette.headerSubtitle;
  ctx.lineWidth = 1.4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(chevX, titleY - 3);
  ctx.lineTo(chevX + 3, titleY);
  ctx.lineTo(chevX, titleY + 3);
  ctx.stroke();

  ctx.restore();
  return headerH;
}

function drawReactionGlyph(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  type: ReactionType,
  cx: number,
  cy: number,
  color: string,
  fontFamily: string
): void {
  ctx.save();
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  switch (type) {
    case 'love': {
      ctx.beginPath();
      const s = 0.56;
      ctx.moveTo(cx, cy + 5.5 * s);
      ctx.bezierCurveTo(cx - 10 * s, cy - 1 * s, cx - 10 * s, cy - 8 * s, cx - 4.5 * s, cy - 8 * s);
      ctx.bezierCurveTo(cx - 1.5 * s, cy - 8 * s, cx, cy - 5.5 * s, cx, cy - 4.2 * s);
      ctx.bezierCurveTo(cx, cy - 5.5 * s, cx + 1.5 * s, cy - 8 * s, cx + 4.5 * s, cy - 8 * s);
      ctx.bezierCurveTo(cx + 10 * s, cy - 8 * s, cx + 10 * s, cy - 1 * s, cx, cy + 5.5 * s);
      ctx.fill();
      break;
    }
    case 'like':
      ctx.font = `600 11px ${fontFamily}`;
      ctx.fillText('▲', cx, cy + 0.5);
      break;
    case 'dislike':
      ctx.font = `600 11px ${fontFamily}`;
      ctx.fillText('▼', cx, cy + 0.5);
      break;
    case 'laugh':
      ctx.font = `700 10px ${fontFamily}`;
      ctx.fillText('HA', cx, cy + 0.5);
      break;
    case 'emphasize':
      ctx.font = `800 13px ${fontFamily}`;
      ctx.fillText('!!', cx, cy + 0.5);
      break;
    case 'question':
      ctx.font = `800 13px ${fontFamily}`;
      ctx.fillText('?', cx, cy + 0.5);
      break;
  }
  ctx.restore();
}

function drawTapback(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  block: RenderableMessageBlock,
  palette: MessageThemePalette,
  fontFamily: string,
  popScale: number
): void {
  const latest = block.reactions[block.reactions.length - 1];
  if (!latest || popScale <= 0.01) return;

  const r = 13;
  const cx = block.isMe ? block.bubbleX - 2 : block.bubbleX + block.bubbleW + 2;
  const cy = block.bubbleY - 2;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(popScale, popScale);
  ctx.translate(-cx, -cy);

  ctx.beginPath();
  ctx.arc(cx, cy, r + 1.5, 0, Math.PI * 2);
  ctx.fillStyle = palette.tapbackBorder;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = latest.byMe ? palette.tapbackSelectedBg : palette.tapbackBg;
  ctx.fill();

  const dotDir = block.isMe ? 1 : -1;
  ctx.beginPath();
  ctx.arc(cx + dotDir * 6.5, cy + 10.5, 3, 0, Math.PI * 2);
  ctx.fill();

  drawReactionGlyph(
    ctx,
    latest.type,
    cx,
    cy,
    latest.byMe ? palette.tapbackSelectedText : palette.tapbackText,
    fontFamily
  );
  ctx.restore();
}

function drawTypingIndicator(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x: number,
  y: number,
  timeSeconds: number,
  scaleIn: number,
  theme: MessageTheme,
  palette: MessageThemePalette
): void {
  const { metrics } = theme;
  const w = metrics.typingBubbleWidthPt;
  const h = metrics.typingBubbleHeightPt;

  ctx.save();
  ctx.globalAlpha = Math.min(1, scaleIn * 1.25);
  ctx.translate(x + 12, y + h);
  ctx.scale(0.85 + scaleIn * 0.15, 0.85 + scaleIn * 0.15);
  ctx.translate(-(x + 12), -(y + h));

  ctx.fillStyle = palette.incomingBubble;
  drawBubblePath(ctx, x, y, w, h, metrics.bubbleRadiusPt, 'incoming', 1);
  ctx.fill();

  drawTypingDots(ctx, x, y, w, h, timeSeconds, theme, palette);
  ctx.restore();
}

function drawTypingDots(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  timeSeconds: number,
  theme: MessageTheme,
  palette: MessageThemePalette,
  alpha = 1
): void {
  const { metrics } = theme;
  ctx.save();
  ctx.globalAlpha *= alpha;
  const startX = x + w / 2 - (metrics.typingDotSizePt + metrics.typingDotGapPt);
  const cy = y + h / 2;

  for (let i = 0; i < 3; i++) {
    const phase = timeSeconds * 5.2 - i * 0.9;
    const pulse = (Math.sin(phase) + 1) / 2;
    const dotR = (metrics.typingDotSizePt / 2) * (0.86 + pulse * 0.22);
    ctx.beginPath();
    ctx.arc(
      startX + i * (metrics.typingDotSizePt + metrics.typingDotGapPt),
      cy - pulse * 1.6,
      dotR,
      0,
      Math.PI * 2
    );
    ctx.fillStyle = pulse > 0.55 ? palette.typingDotActive : palette.typingDot;
    ctx.fill();
  }
  ctx.restore();
}

interface ActiveTypingState {
  text: string;
  activeKey: string | null;
  sendTapScale: number;
}

interface ActiveIncomingTypingState {
  event: CompiledEvent;
  scaleIn: number;
  morphProgress: number;
}

const INCOMING_HANDOFF_DURATION_SEC = 0.22;

interface RenderTimelineIndex {
  incomingMessages: CompiledEvent[];
  incomingTextMessages: CompiledEvent[];
  outgoingMessages: CompiledEvent[];
  reactionAppearByTarget: Map<string, number>;
  receiptEventByTarget: Map<string, CompiledEvent>;
}

const renderTimelineIndexes = new WeakMap<CompiledTimeline, RenderTimelineIndex>();

function getRenderTimelineIndex(compiled: CompiledTimeline): RenderTimelineIndex {
  const cached = renderTimelineIndexes.get(compiled);
  if (cached) return cached;

  const index: RenderTimelineIndex = {
    incomingMessages: [],
    incomingTextMessages: [],
    outgoingMessages: [],
    reactionAppearByTarget: new Map(),
    receiptEventByTarget: new Map(),
  };

  for (const ev of compiled.events) {
    if (ev.kind === 'message') {
      if (ev.isMe) {
        index.outgoingMessages.push(ev);
      } else {
        index.incomingMessages.push(ev);
        if (ev.text !== undefined) index.incomingTextMessages.push(ev);
      }
    } else if (ev.kind === 'react' && ev.targetItemId) {
      index.reactionAppearByTarget.set(ev.targetItemId, ev.appearTime);
    } else if (ev.kind === 'read' && ev.targetItemId) {
      index.receiptEventByTarget.set(ev.targetItemId, ev);
    }
  }

  renderTimelineIndexes.set(compiled, index);
  return index;
}

function latestEventAtOrBefore(
  events: CompiledEvent[],
  timeSeconds: number,
  timeKey: 'actionStartTime' | 'appearTime'
): CompiledEvent | null {
  let low = 0;
  let high = events.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (events[middle][timeKey] <= timeSeconds) low = middle + 1;
    else high = middle;
  }
  return low > 0 ? events[low - 1] : null;
}

function getActiveOutgoingTyping(
  index: RenderTimelineIndex,
  timeSeconds: number
): ActiveTypingState | null {
  const ev = latestEventAtOrBefore(index.outgoingMessages, timeSeconds, 'actionStartTime');
  if (!ev?.text || timeSeconds >= ev.appearTime) return null;

  const sendTapWindow = Math.min(0.14, ev.typingDuration * 0.25);
  const typingEnd = ev.appearTime - sendTapWindow;
  const chars = Array.from(ev.text);

  if (timeSeconds >= typingEnd) {
    const tapProgress = (timeSeconds - typingEnd) / Math.max(0.01, sendTapWindow);
    const sendTapScale =
      tapProgress < 0.5 ? 1 - tapProgress * 0.28 : 0.86 + (tapProgress - 0.5) * 0.28;
    return {
      text: ev.text,
      activeKey: null,
      sendTapScale,
    };
  }

  const visibleCount = getTypingCharacterCount(
    ev.text,
    timeSeconds - ev.actionStartTime,
    typingEnd - ev.actionStartTime
  );
  const partial = chars.slice(0, visibleCount).join('');
  const lastChar = chars[visibleCount - 1]?.toLowerCase() ?? null;
  return {
    text: partial,
    activeKey: lastChar === ' ' ? 'space' : lastChar,
    sendTapScale: 1,
  };
}

function getActiveIncomingTyping(
  index: RenderTimelineIndex,
  timeSeconds: number
): ActiveIncomingTypingState | null {
  const activeMessage = latestEventAtOrBefore(
    index.incomingMessages,
    timeSeconds,
    'actionStartTime'
  );
  if (activeMessage && timeSeconds < activeMessage.appearTime) {
    const elapsed = timeSeconds - activeMessage.actionStartTime;
    return {
      event: activeMessage,
      scaleIn: easeOutCubic(elapsed / 0.22),
      morphProgress: 0,
    };
  }

  const lastMessage = latestEventAtOrBefore(
    index.incomingTextMessages,
    timeSeconds,
    'appearTime'
  );
  if (!lastMessage || timeSeconds >= lastMessage.appearTime + INCOMING_HANDOFF_DURATION_SEC) {
    return null;
  }
  return {
    event: lastMessage,
    scaleIn: 1,
    morphProgress: easeOutCubic(
      (timeSeconds - lastMessage.appearTime) / INCOMING_HANDOFF_DURATION_SEC
    ),
  };
}

function drawInputBar(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  y: number,
  project: ProjectRecord,
  theme: MessageTheme,
  palette: MessageThemePalette,
  typingState: ActiveTypingState | null
): void {
  const { metrics } = theme;
  const w = metrics.screenWidthPt;

  ctx.save();
  ctx.fillStyle = palette.inputBarBg;
  ctx.fillRect(0, y, w, metrics.inputBarHeightPt);

  const plusCx = 28;
  const centerY = y + metrics.inputBarHeightPt / 2;
  ctx.beginPath();
  ctx.arc(plusCx, centerY, 14.5, 0, Math.PI * 2);
  ctx.fillStyle = palette.inputPlusBg;
  ctx.fill();
  ctx.strokeStyle = palette.inputPlusIcon;
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(plusCx - 5.5, centerY);
  ctx.lineTo(plusCx + 5.5, centerY);
  ctx.moveTo(plusCx, centerY - 5.5);
  ctx.lineTo(plusCx, centerY + 5.5);
  ctx.stroke();

  const fieldX = 52;
  const fieldW = w - fieldX - 14;
  const fieldH = metrics.inputFieldHeightPt;
  const fieldY = centerY - fieldH / 2;
  drawRoundedRectPath(ctx, fieldX, fieldY, fieldW, fieldH, metrics.inputFieldRadiusPt);
  ctx.fillStyle = palette.inputFieldBg;
  ctx.fill();
  ctx.strokeStyle = palette.inputFieldBorder;
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.save();
  ctx.beginPath();
  ctx.rect(fieldX + 10, fieldY, fieldW - 44, fieldH);
  ctx.clip();

  if (typingState && typingState.text.length > 0) {
    ctx.fillStyle = palette.headerTitle;
    ctx.font = `400 ${metrics.inputFontSizePt}px ${metrics.fontFamily}`;
    const fullW = ctx.measureText(typingState.text).width;
    const availW = fieldW - 50;
    const tx = fullW > availW ? fieldX + 14 - (fullW - availW) : fieldX + 14;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(typingState.text, tx, centerY + 0.5);
  } else {
    ctx.fillStyle = palette.inputPlaceholder;
    ctx.font = `400 ${metrics.inputFontSizePt}px ${metrics.fontFamily}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(project.settings.smsMode ? 'Text Message' : 'iMessage', fieldX + 14, centerY + 0.5);
  }
  ctx.restore();

  if (typingState && typingState.text.length > 0) {
    // Blue/green iOS send arrow circle with tap animation
    const sendCx = fieldX + fieldW - 18;
    ctx.save();
    ctx.translate(sendCx, centerY);
    ctx.scale(typingState.sendTapScale, typingState.sendTapScale);
    ctx.beginPath();
    ctx.arc(0, 0, 13.5, 0, Math.PI * 2);
    ctx.fillStyle = project.settings.smsMode ? palette.sendBtnBgSms : palette.sendBtnBg;
    ctx.fill();

    ctx.strokeStyle = palette.sendBtnIcon;
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(0, 5.5);
    ctx.lineTo(0, -5.5);
    ctx.moveTo(-4.5, -1);
    ctx.lineTo(0, -5.5);
    ctx.lineTo(4.5, -1);
    ctx.stroke();
    ctx.restore();
  } else {
    const micX = fieldX + fieldW - 18;
    ctx.fillStyle = palette.inputMicIcon;
    ctx.beginPath();
    ctx.roundRect(micX - 3, centerY - 7, 6, 10, 3);
    ctx.fill();
    ctx.strokeStyle = palette.inputMicIcon;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(micX, centerY - 1, 5.5, 0, Math.PI);
    ctx.moveTo(micX, centerY + 4.5);
    ctx.lineTo(micX, centerY + 7.5);
    ctx.stroke();
  }

  ctx.restore();
}

const KEY_ROWS = [
  ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
  ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l'],
  ['z', 'x', 'c', 'v', 'b', 'n', 'm'],
];

function drawKeyboard(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  y: number,
  theme: MessageTheme,
  palette: MessageThemePalette,
  activeKey: string | null
): void {
  const { metrics } = theme;
  const w = metrics.screenWidthPt;
  const h = metrics.keyboardHeightPt;

  ctx.save();
  ctx.fillStyle = palette.keyboardBg;
  ctx.fillRect(0, y, w, h);

  const keyH = 42;
  const rowGap = 11;
  const keyGap = 6;
  const padX = 4;
  const keyW = (w - padX * 2 - keyGap * 9) / 10;

  let poppedKey: { x: number; y: number; w: number; h: number; label: string } | null = null;

  const drawKey = (
    kx: number,
    ky: number,
    kw: number,
    kh: number,
    label: string,
    alt = false,
    fontSize = 21
  ) => {
    const isPressed = activeKey !== null && activeKey === label.toLowerCase();
    ctx.fillStyle = palette.keyShadow;
    drawRoundedRectPath(ctx, kx, ky + 1, kw, kh, 5);
    ctx.fill();

    ctx.fillStyle = isPressed ? palette.keyAltBg : alt ? palette.keyAltBg : palette.keyBg;
    drawRoundedRectPath(ctx, kx, ky, kw, kh, 5);
    ctx.fill();

    ctx.fillStyle = palette.keyText;
    ctx.font = `${alt ? 500 : 400} ${fontSize}px ${metrics.fontFamily}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, kx + kw / 2, ky + kh / 2 + 0.5);

    if (isPressed && label.length === 1) {
      poppedKey = { x: kx, y: ky, w: kw, h: kh, label };
    }
  };

  let rowY = y + 10;
  KEY_ROWS[0].forEach((ch, i) => {
    drawKey(padX + i * (keyW + keyGap), rowY, keyW, keyH, ch);
  });

  rowY += keyH + rowGap;
  const r2Start = (w - (9 * keyW + 8 * keyGap)) / 2;
  KEY_ROWS[1].forEach((ch, i) => {
    drawKey(r2Start + i * (keyW + keyGap), rowY, keyW, keyH, ch);
  });

  rowY += keyH + rowGap;
  const sideW = 42;
  drawKey(padX, rowY, sideW, keyH, '⇧', true, 17);
  const r3Start = (w - (7 * keyW + 6 * keyGap)) / 2;
  KEY_ROWS[2].forEach((ch, i) => {
    drawKey(r3Start + i * (keyW + keyGap), rowY, keyW, keyH, ch);
  });
  drawKey(w - padX - sideW, rowY, sideW, keyH, '⌫', true, 16);

  rowY += keyH + rowGap;
  drawKey(padX, rowY, 44, keyH, '123', true, 14);
  drawKey(padX + 44 + keyGap, rowY, 42, keyH, '☺', true, 17);
  const returnW = 86;
  const spaceX = padX + 44 + keyGap + 42 + keyGap;
  const spaceW = w - padX - returnW - keyGap - spaceX;
  drawKey(spaceX, rowY, spaceW, keyH, 'space', false, 15);
  drawKey(w - padX - returnW, rowY, returnW, keyH, 'return', true, 15);

  // iOS key popup bubble for active key
  if (poppedKey !== null) {
    const pk = poppedKey as { x: number; y: number; w: number; h: number; label: string };
    const popW = pk.w + 14;
    const popH = pk.h + 10;
    const popX = Math.max(4, Math.min(w - popW - 4, pk.x - 7));
    const popY = pk.y - popH + 4;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.22)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 2;
    ctx.fillStyle = palette.keyBg;
    drawRoundedRectPath(ctx, popX, popY, popW, popH, 8);
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = palette.keyText;
    ctx.font = `400 28px ${metrics.fontFamily}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(pk.label, popX + popW / 2, popY + popH / 2 + 1);
  }

  ctx.fillStyle = palette.homeIndicator;
  ctx.globalAlpha = 0.85;
  drawRoundedRectPath(ctx, w / 2 - 67, y + h - 13, 134, 5, 2.5);
  ctx.fill();

  ctx.restore();
}

function drawMessagesBody(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  project: ProjectRecord,
  timeSeconds: number,
  topY: number,
  viewportH: number,
  theme: MessageTheme,
  palette: MessageThemePalette,
  compiled: CompiledTimeline,
  options?: RenderFrameOptions,
  precomputedLayout?: ReturnType<typeof computeChatLayout>
): number {
  const { metrics } = theme;
  const isGroup = project.script.chat.type === 'group';
  const showAll = Boolean(options?.showAllSettled);

  const layout = precomputedLayout ?? computeChatLayout(ctx, project.script, metrics, theme.id);
  const timelineIndex = getRenderTimelineIndex(compiled);
  const incomingTyping = showAll ? null : getActiveIncomingTyping(timelineIndex, timeSeconds);
  const incomingTypingBlock = incomingTyping
    ? layout.blocks.find(
        (block): block is RenderableMessageBlock =>
          block.kind === 'message' && block.item.id === incomingTyping.event.itemId
      )
    : undefined;
  const isTypingPhase = Boolean(
    incomingTyping && timeSeconds < incomingTyping.event.appearTime
  );

  // Determine which blocks have appeared at timeSeconds
  let lastVisibleEndY = 12;
  let prevVisibleEndY = 12;
  let latestAppearTime = 0;

  const { reactionAppearByTarget, receiptEventByTarget } = timelineIndex;

  const REACTION_TOP_PAD_PT = 14;
  const getReactionPadTop = (block: ReturnType<typeof computeChatLayout>['blocks'][number]): number => {
    if (block.kind !== 'message' || block.reactions.length === 0) return 0;
    if (showAll) return REACTION_TOP_PAD_PT;
    const reactAppear = reactionAppearByTarget.get(block.item.id);
    if (reactAppear === undefined || timeSeconds < reactAppear) return 0;
    return REACTION_TOP_PAD_PT * easeOutCubic((timeSeconds - reactAppear) / 0.22);
  };

  // First pass: calculate spring scroll target from visible blocks + smooth reaction spacing
  let runningPadForScroll = 0;
  let incomingTypingYShift = 0;
  for (const block of layout.blocks) {
    if (block === incomingTypingBlock) {
      incomingTypingYShift = runningPadForScroll;
    }
    const ev = compiled.byItemId[block.item.id];
    const visible = showAll || (ev ? timeSeconds >= ev.appearTime : true);
    if (!visible) continue;

    runningPadForScroll += getReactionPadTop(block);
    const morphProgress =
      !showAll &&
      incomingTyping &&
      block.kind === 'message' &&
      block.item.id === incomingTyping.event.itemId &&
      block.item.kind === 'text' &&
      !block.isEmojiOnly &&
      timeSeconds >= incomingTyping.event.appearTime
        ? incomingTyping.morphProgress
        : null;
    const blockBottom =
      morphProgress !== null && block.kind === 'message'
        ? block.bubbleY +
          metrics.typingBubbleHeightPt +
          (block.bubbleH - metrics.typingBubbleHeightPt) * morphProgress +
          runningPadForScroll +
          12
        : block.y + runningPadForScroll + block.height + 12;
    if (ev && ev.appearTime > latestAppearTime) {
      prevVisibleEndY =
        morphProgress !== null && block === incomingTypingBlock
          ? Math.max(
              lastVisibleEndY,
              block.kind === 'message'
                ? block.bubbleY +
                    incomingTypingYShift +
                    metrics.typingBubbleHeightPt +
                    12
                : lastVisibleEndY
            )
          : lastVisibleEndY;
      latestAppearTime = ev.appearTime;
    }
    lastVisibleEndY = Math.max(lastVisibleEndY, blockBottom);
  }

  if (isTypingPhase && incomingTyping && incomingTypingBlock) {
    prevVisibleEndY = lastVisibleEndY;
    lastVisibleEndY = Math.max(
      lastVisibleEndY,
      incomingTypingBlock.bubbleY +
        metrics.typingBubbleHeightPt +
        incomingTypingYShift +
        12
    );
    if (incomingTyping.event.actionStartTime > latestAppearTime) {
      latestAppearTime = incomingTyping.event.actionStartTime;
    }
  } else if (isTypingPhase && incomingTyping) {
    prevVisibleEndY = lastVisibleEndY;
    lastVisibleEndY += metrics.typingBubbleHeightPt + 12;
    latestAppearTime = Math.max(latestAppearTime, incomingTyping.event.actionStartTime);
  }

  const targetScroll = Math.max(0, lastVisibleEndY - viewportH);
  const prevScroll = Math.max(0, prevVisibleEndY - viewportH);
  const scrollSpring = showAll ? 1 : evaluateSpring(Math.max(0, timeSeconds - latestAppearTime), 220, 24);
  const smoothScrollY = prevScroll + (targetScroll - prevScroll) * scrollSpring;

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, topY, metrics.screenWidthPt, viewportH);
  ctx.clip();
  ctx.translate(0, topY - smoothScrollY);

  // Track last outgoing message for Delivered -> Read transition
  let lastVisibleOutgoingId: string | null = null;
  for (const block of layout.blocks) {
    if (block.kind !== 'message' || !block.isMe) continue;
    const ev = compiled.byItemId[block.item.id];
    if (showAll || (ev && timeSeconds >= ev.appearTime)) {
      lastVisibleOutgoingId = block.item.id;
    }
  }

  let runningReactionShift = 0;
  for (let blockIdx = 0; blockIdx < layout.blocks.length; blockIdx++) {
    const block = layout.blocks[blockIdx];
    const ev = compiled.byItemId[block.item.id];
    if (!showAll && ev && timeSeconds < ev.appearTime) {
      continue;
    }

    runningReactionShift += getReactionPadTop(block);
    const yShift = runningReactionShift;

    const elapsed = showAll || !ev ? 2 : Math.max(0, timeSeconds - ev.appearTime);

    if (block.kind === 'system') {
      const alpha = showAll ? 1 : easeOutCubic(elapsed / 0.22);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = palette.systemText;
      ctx.font = `500 ${metrics.systemFontSizePt}px ${metrics.fontFamily}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(block.item.system, metrics.screenWidthPt / 2, block.y + yShift + block.height / 2);
      ctx.restore();
      continue;
    }

    const morphProgress =
      !showAll &&
      incomingTyping &&
      block.item.kind === 'text' &&
      !block.isEmojiOnly &&
      block.item.id === incomingTyping.event.itemId &&
      timeSeconds >= incomingTyping.event.appearTime
        ? incomingTyping.morphProgress
        : null;

    // Dynamic tail amount: every bubble always enters with a full tail (1) and
    // smoothly morphs it out (1 -> 0) only when the next message from the same account enters.
    let tailAmount = 1;
    let showDynamicAvatar = false;
    if (block.isEmojiOnly) {
      tailAmount = 0;
    } else if (showAll) {
      tailAmount = block.isLastInRun ? 1 : 0;
      showDynamicAvatar = block.showGroupAvatar;
    } else {
      const nextBlock = blockIdx < layout.blocks.length - 1 ? layout.blocks[blockIdx + 1] : null;
      const sameAsNext =
        nextBlock?.kind === 'message' &&
        nextBlock.person.id === block.person.id &&
        !nextBlock.isEmojiOnly;
      if (sameAsNext && nextBlock) {
        const nextEv = compiled.byItemId[nextBlock.item.id];
        if (nextEv && timeSeconds >= nextEv.appearTime) {
          tailAmount = 1 - easeOutCubic((timeSeconds - nextEv.appearTime) / 0.22);
        }
      }
      showDynamicAvatar = isGroup && !block.isMe && tailAmount > 0.35;
    }

    const spring =
      showAll || morphProgress !== null ? 1 : evaluateSpring(elapsed, 300, 22);
    const enterY = (1 - spring) * (block.isMe ? 26 : 12);
    const enterScale = 0.88 + spring * 0.12;
    const enterAlpha =
      showAll || morphProgress !== null ? 1 : Math.min(1, elapsed / 0.14);

    ctx.save();
    ctx.globalAlpha = enterAlpha;
    const anchorX = block.isMe ? block.bubbleX + block.bubbleW : block.bubbleX;
    const anchorY = block.bubbleY + block.bubbleH;
    ctx.translate(0, yShift);
    ctx.translate(anchorX, anchorY + enterY);
    ctx.scale(enterScale, enterScale);
    ctx.translate(-anchorX, -anchorY);

    if (block.showSenderName) {
      ctx.save();
      if (morphProgress !== null) ctx.globalAlpha *= morphProgress;
      ctx.fillStyle = palette.senderNameText;
      ctx.font = `400 ${metrics.groupSenderNameFontSizePt}px ${metrics.fontFamily}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(
        block.person.name,
        block.bubbleX + metrics.groupSenderNameMarginLeftPt,
        block.bubbleY - metrics.groupSenderNameMarginBottomPt
      );
      ctx.restore();
    }

    if (showDynamicAvatar) {
      ctx.save();
      ctx.globalAlpha *= showAll ? 1 : Math.min(1, tailAmount * 1.4);
      if (morphProgress !== null) ctx.globalAlpha *= morphProgress;
      drawAvatarCircle(
        ctx,
        metrics.sidePaddingPt + metrics.groupAvatarSizePt / 2,
        block.bubbleY + block.bubbleH - metrics.groupAvatarSizePt / 2,
        metrics.groupAvatarSizePt,
        block.person,
        palette,
        metrics.fontFamily
      );
      ctx.restore();
    }

    if (block.item.kind === 'image') {
      const img = options?.imageAssets?.[block.item.image];
      ctx.save();
      drawBubblePath(
        ctx,
        block.bubbleX,
        block.bubbleY,
        block.bubbleW,
        block.bubbleH,
        metrics.imageBubbleRadiusPt,
        block.isMe ? 'outgoing' : 'incoming',
        tailAmount
      );
      ctx.clip();

      if (img) {
        ctx.drawImage(img, block.bubbleX, block.bubbleY, block.bubbleW, block.bubbleH);
      } else {
        ctx.fillStyle = palette.incomingBubble;
        ctx.fillRect(block.bubbleX, block.bubbleY, block.bubbleW, block.bubbleH);
        ctx.fillStyle = palette.systemText;
        ctx.font = `500 12px ${metrics.fontFamily}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(
          block.item.image,
          block.bubbleX + block.bubbleW / 2,
          block.bubbleY + block.bubbleH / 2
        );
      }
      ctx.restore();
    } else if (block.isEmojiOnly) {
      ctx.save();
      ctx.font = `400 ${metrics.emojiOnlyFontSizePt}px ${metrics.fontFamily}`;
      ctx.textAlign = block.isMe ? 'right' : 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        block.item.text.trim(),
        block.isMe ? block.bubbleX + block.bubbleW : block.bubbleX,
        block.bubbleY + block.bubbleH / 2
      );
      ctx.restore();
    } else {
      const bubbleColor = block.isMe
        ? project.settings.smsMode
          ? palette.outgoingBubbleSms
          : palette.outgoingBubble
        : palette.incomingBubble;
      const textColor = block.isMe ? palette.outgoingText : palette.incomingText;
      const linkColor = block.isMe ? palette.outgoingLink : palette.incomingLink;
      const bubbleMorph = morphProgress ?? 1;
      const bubbleW =
        morphProgress === null
          ? block.bubbleW
          : metrics.typingBubbleWidthPt +
            (block.bubbleW - metrics.typingBubbleWidthPt) * bubbleMorph;
      const bubbleH =
        morphProgress === null
          ? block.bubbleH
          : metrics.typingBubbleHeightPt +
            (block.bubbleH - metrics.typingBubbleHeightPt) * bubbleMorph;
      const bubbleY = block.bubbleY;

      ctx.save();
      ctx.fillStyle = bubbleColor;
      drawBubblePath(
        ctx,
        block.bubbleX,
        bubbleY,
        bubbleW,
        bubbleH,
        metrics.bubbleRadiusPt,
        block.isMe ? 'outgoing' : 'incoming',
        morphProgress === null
          ? tailAmount
          : 1 + (tailAmount - 1) * bubbleMorph
      );
      ctx.fill();

      if (morphProgress !== null && morphProgress < 1) {
        drawTypingDots(
          ctx,
          block.bubbleX,
          bubbleY,
          bubbleW,
          bubbleH,
          timeSeconds,
          theme,
          palette,
          1 - morphProgress
        );
      }

      ctx.font = `400 ${metrics.bodyFontSizePt}px ${metrics.fontFamily}`;
      ctx.textBaseline = 'top';

      ctx.save();
      if (morphProgress !== null) ctx.globalAlpha *= morphProgress;
      block.lines.forEach((line, lineIdx) => {
        const lineY =
          bubbleY +
          metrics.bubblePaddingYPt +
          lineIdx * metrics.bodyLineHeightPt +
          (metrics.bodyLineHeightPt - metrics.bodyFontSizePt) / 2;

        const baseX = line.isRtl
          ? block.bubbleX + bubbleW - metrics.bubblePaddingXPt
          : block.bubbleX + metrics.bubblePaddingXPt;

        if (line.isRtl) {
          ctx.direction = 'rtl';
          ctx.textAlign = 'right';
          ctx.fillStyle = textColor;
          ctx.fillText(line.text, baseX, lineY);
          ctx.direction = 'ltr';
        } else {
          ctx.textAlign = 'left';
          for (const tok of line.tokens) {
            ctx.fillStyle = tok.isLink ? linkColor : textColor;
            ctx.fillText(tok.text, baseX + tok.x, lineY);
            if (tok.isLink) {
              ctx.strokeStyle = linkColor;
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.moveTo(baseX + tok.x, lineY + metrics.bodyFontSizePt + 1);
              ctx.lineTo(baseX + tok.x + tok.width, lineY + metrics.bodyFontSizePt + 1);
              ctx.stroke();
            }
          }
        }
      });
      ctx.restore();
      ctx.restore();
    }

    // Animated tapback pop with overshoot spring
    if (block.reactions.length > 0) {
      const reactAppear = reactionAppearByTarget.get(block.item.id);
      if (showAll || reactAppear === undefined || timeSeconds >= reactAppear) {
        const popScale =
          showAll || reactAppear === undefined
            ? 1
            : evaluateSpring(timeSeconds - reactAppear, 420, 15);
        drawTapback(ctx, block, palette, metrics.fontFamily, popScale);
      }
    }

    ctx.restore();

    // Delivered -> Read receipt crossfade on latest outgoing message
    if (options?.showReceipts !== false && block.isMe && block.item.id === lastVisibleOutgoingId) {
      const receiptEv = receiptEventByTarget.get(block.item.id);
      let label: string | null = null;
      let receiptAlpha = 0;

      if (showAll && block.receiptLabel) {
        label = block.receiptLabel;
        receiptAlpha = 1;
      } else if (receiptEv && timeSeconds >= receiptEv.appearTime) {
        label = receiptEv.receiptLabel ?? 'Read';
        receiptAlpha = easeOutCubic((timeSeconds - receiptEv.appearTime) / 0.25);
      } else if (ev && timeSeconds >= ev.appearTime + 0.2) {
        label = 'Delivered';
        receiptAlpha = easeOutCubic((timeSeconds - (ev.appearTime + 0.2)) / 0.28);
      }

      if (label && receiptAlpha > 0.01) {
        ctx.save();
        ctx.globalAlpha = receiptAlpha;
        ctx.fillStyle = palette.receiptText;
        ctx.font = `500 ${metrics.receiptFontSizePt}px ${metrics.fontFamily}`;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'top';
        ctx.fillText(
          label,
          metrics.screenWidthPt - metrics.sidePaddingPt,
          block.bubbleY + yShift + block.bubbleH + metrics.receiptMarginTopPt
        );
        ctx.restore();
      }
    }
  }

  if (isTypingPhase && incomingTyping) {
    if (incomingTypingBlock?.showSenderName) {
      ctx.save();
      ctx.fillStyle = palette.senderNameText;
      ctx.font = `400 ${metrics.groupSenderNameFontSizePt}px ${metrics.fontFamily}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(
        incomingTypingBlock.person.name,
        incomingTypingBlock.bubbleX +
          metrics.groupSenderNameMarginLeftPt +
          incomingTypingYShift,
        incomingTypingBlock.bubbleY +
          incomingTypingYShift -
          metrics.groupSenderNameMarginBottomPt
      );
      ctx.restore();
    }
    const typingX =
      incomingTypingBlock?.bubbleX ??
      (isGroup
        ? metrics.sidePaddingPt + metrics.groupAvatarSizePt + metrics.groupAvatarGapPt
        : metrics.sidePaddingPt);
    const typingY = incomingTypingBlock
      ? incomingTypingBlock.bubbleY + incomingTypingYShift
      : Math.max(12, lastVisibleEndY - metrics.typingBubbleHeightPt - 12);
    drawTypingIndicator(
      ctx,
      typingX,
      typingY,
      timeSeconds,
      incomingTyping.scaleIn,
      theme,
      palette
    );
  }

  ctx.restore();
  return lastVisibleEndY;
}

/**
 * Pure deterministic rendering entry point used by BOTH live preview and MP4 export.
 */
export function renderFrame(
  project: ProjectRecord,
  timeSeconds: number,
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  options?: RenderFrameOptions
): void {
  const width = options?.width ?? ctx.canvas.width;
  const height = options?.height ?? ctx.canvas.height;
  const theme = options?.theme ?? APPLE_MESSAGES_THEME;
  const palette = theme.palettes[project.settings.chatTheme];
  const { metrics } = theme;
  const compiled = options?.compiled ?? compileTimeline(project.script);
  const showAll = Boolean(options?.showAllSettled);
  const timelineIndex = getRenderTimelineIndex(compiled);
  const typingState = showAll ? null : getActiveOutgoingTyping(timelineIndex, timeSeconds);

  ctx.save();
  ctx.clearRect(0, 0, width, height);

  // Layer 1: Background (with cover-fit crop, zoom, and pan for videos/images)
  if (options?.backgroundSource) {
    const src = options.backgroundSource as HTMLVideoElement | HTMLImageElement | HTMLCanvasElement;
    const srcW =
      'videoWidth' in src && src.videoWidth
        ? src.videoWidth
        : 'naturalWidth' in src && src.naturalWidth
        ? src.naturalWidth
        : (src as { width?: number }).width || width;
    const srcH =
      'videoHeight' in src && src.videoHeight
        ? src.videoHeight
        : 'naturalHeight' in src && src.naturalHeight
        ? src.naturalHeight
        : (src as { height?: number }).height || height;

    const zoom = Math.max(1, project.settings.backgroundZoom ?? 1);
    const coverScale = Math.max(width / srcW, height / srcH) * zoom;
    const drawW = srcW * coverScale;
    const drawH = srcH * coverScale;
    const maxPanX = Math.max(0, (drawW - width) / 2);
    const maxPanY = Math.max(0, (drawH - height) / 2);
    const drawX = (width - drawW) / 2 + (project.settings.backgroundCropX ?? 0) * maxPanX;
    const drawY = (height - drawH) / 2 + (project.settings.backgroundCropY ?? 0) * maxPanY;

    ctx.fillStyle = project.settings.backgroundColor;
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(options.backgroundSource, drawX, drawY, drawW, drawH);
  } else if (!options?.transparentBackground) {
    ctx.fillStyle = project.settings.backgroundColor;
    ctx.fillRect(0, 0, width, height);
  }

  // Layer 2: Optional dim overlay
  if (!options?.transparentBackground && project.settings.backgroundDim > 0) {
    ctx.fillStyle = `rgba(0, 0, 0, ${project.settings.backgroundDim})`;
    ctx.fillRect(0, 0, width, height);
  }

  // Layer 3: Chat interface
  const canvasScaleToPt = width / metrics.screenWidthPt;

  if (project.settings.displayMode === 'full') {
    const screenHeightPt = height / canvasScaleToPt;
    ctx.save();
    ctx.scale(canvasScaleToPt, canvasScaleToPt);

    if (!options?.transparentBackground) {
      ctx.fillStyle = palette.background;
      ctx.fillRect(0, 0, metrics.screenWidthPt, screenHeightPt);
    }

    const headerH = drawHeader(ctx, project, theme, palette, true);
    const showKb = project.settings.showKeyboard;
    const keyboardH = showKb ? metrics.keyboardHeightPt : 0;
    const inputH = metrics.inputBarHeightPt;
    const bodyH = Math.max(40, screenHeightPt - headerH - inputH - keyboardH);

    drawMessagesBody(
      ctx,
      project,
      timeSeconds,
      headerH,
      bodyH,
      theme,
      palette,
      compiled,
      options
    );
    drawInputBar(ctx, headerH + bodyH, project, theme, palette, typingState);

    if (showKb) {
      drawKeyboard(ctx, headerH + bodyH + inputH, theme, palette, typingState?.activeKey ?? null);
    }

    ctx.restore();
  } else {
    const cardScale = project.settings.cardScale;
    const cardDrawWidth = width * 0.88 * cardScale;
    const ptScale = cardDrawWidth / metrics.screenWidthPt;
    const edgePadPx = Math.round(48 * (height / 1920));
    const maxCardHeightPx = Math.min(
      height * metrics.cardMaxHeightRatio,
      height - edgePadPx * 2
    );
    const maxCardHeightPt = maxCardHeightPx / ptScale;

    ctx.save();
    ctx.scale(ptScale, ptScale);
    const layout = computeChatLayout(ctx, project.script, metrics, theme.id);
    ctx.restore();

    // Measure current visible height so floating card grows dynamically as messages & reactions land!
    const reactAppearMap = timelineIndex.reactionAppearByTarget;
    const incomingTyping = showAll ? null : getActiveIncomingTyping(timelineIndex, timeSeconds);
    const incomingTypingBlock = incomingTyping
      ? layout.blocks.find(
          (block): block is RenderableMessageBlock =>
            block.kind === 'message' && block.item.id === incomingTyping.event.itemId
        )
      : undefined;
    let incomingTypingCardShift = 0;
    let visibleContentH = 44;
    let cardReactShift = 0;
    for (const block of layout.blocks) {
      if (block === incomingTypingBlock) {
        incomingTypingCardShift = cardReactShift;
      }
      const ev = compiled.byItemId[block.item.id];
      if (showAll || (ev && timeSeconds >= ev.appearTime)) {
        if (block.kind === 'message' && block.reactions.length > 0) {
          const rAt = reactAppearMap.get(block.item.id);
          if (showAll) cardReactShift += 14;
          else if (rAt !== undefined && timeSeconds >= rAt) {
            cardReactShift += 14 * easeOutCubic((timeSeconds - rAt) / 0.22);
          }
        }
        const morphProgress =
          !showAll &&
          incomingTyping &&
          block.kind === 'message' &&
          block.item.kind === 'text' &&
          !block.isEmojiOnly &&
          block.item.id === incomingTyping.event.itemId &&
          timeSeconds >= incomingTyping.event.appearTime
            ? incomingTyping.morphProgress
            : null;
        const blockBottom =
          morphProgress !== null && block.kind === 'message'
            ? block.bubbleY +
              metrics.typingBubbleHeightPt +
              (block.bubbleH - metrics.typingBubbleHeightPt) * morphProgress +
              cardReactShift +
              12
            : block.y + cardReactShift + block.height + 12;
        visibleContentH = Math.max(visibleContentH, blockBottom);
      }
    }
    if (
      incomingTyping &&
      timeSeconds < incomingTyping.event.appearTime &&
      incomingTypingBlock
    ) {
      visibleContentH = Math.max(
        visibleContentH,
        incomingTypingBlock.bubbleY +
          incomingTypingCardShift +
          metrics.typingBubbleHeightPt +
          12
      );
    } else if (
      incomingTyping &&
      timeSeconds < incomingTyping.event.appearTime
    ) {
      visibleContentH += metrics.typingBubbleHeightPt + 12;
    }

    const headerH =
      project.script.chat.type === 'group' ? metrics.headerHeightGroupPt : metrics.headerHeightPt;
    const showInput = project.settings.showKeyboard || typingState !== null;
    const inputH = showInput ? metrics.inputBarHeightPt : 0;
    const cardHeightPt = Math.min(
      maxCardHeightPt,
      headerH + Math.max(76, visibleContentH) + inputH + (showInput ? 0 : metrics.cardPaddingBottomPt)
    );
    const cardHeightPx = cardHeightPt * ptScale;

    const cardX = (width - cardDrawWidth) / 2;
    const rawCardY = (height - cardHeightPx) / 2 + project.settings.cardOffsetY * (height / 1920);
    const cardY = Math.max(edgePadPx, Math.min(height - cardHeightPx - edgePadPx, rawCardY));
    const radiusPx = project.settings.cardRadius * ptScale;

    if (project.settings.cardShadow > 0) {
      ctx.save();
      ctx.shadowColor = `rgba(0, 0, 0, ${Math.min(0.85, project.settings.cardShadow)})`;
      ctx.shadowBlur = 42 * (width / 1080);
      ctx.shadowOffsetY = 16 * (width / 1080);
      ctx.fillStyle = palette.background;
      drawRoundedRectPath(ctx, cardX, cardY, cardDrawWidth, cardHeightPx, radiusPx);
      ctx.fill();
      ctx.restore();
    }

    ctx.save();
    drawRoundedRectPath(ctx, cardX, cardY, cardDrawWidth, cardHeightPx, radiusPx);
    ctx.clip();

    ctx.translate(cardX, cardY);
    ctx.scale(ptScale, ptScale);

    ctx.fillStyle = palette.background;
    ctx.fillRect(0, 0, metrics.screenWidthPt, cardHeightPt);

    drawHeader(ctx, project, theme, palette, false);
    const bodyH = Math.max(
      40,
      cardHeightPt - headerH - inputH - (showInput ? 0 : metrics.cardPaddingBottomPt)
    );
    drawMessagesBody(
      ctx,
      project,
      timeSeconds,
      headerH,
      bodyH,
      theme,
      palette,
      compiled,
      options,
      layout
    );

    if (showInput) {
      drawInputBar(ctx, headerH + bodyH, project, theme, palette, typingState);
    }

    ctx.restore();
  }

  ctx.restore();
}
