import type { MessageThemeMetrics } from '../themes/appleMessages.ts';
import type { ChatScript, ReactionType, ScriptItem, ScriptPerson } from '../types/project.ts';

export interface MeasuredLine {
  text: string;
  width: number;
  isRtl: boolean;
  tokens: MeasuredToken[];
}

export interface MeasuredToken {
  text: string;
  x: number;
  width: number;
  isLink: boolean;
}

export interface RenderableMessageBlock {
  kind: 'message';
  item: Extract<ScriptItem, { kind: 'text' | 'image' }>;
  person: ScriptPerson;
  isMe: boolean;
  isFirstInRun: boolean;
  isLastInRun: boolean;
  showSenderName: boolean;
  showGroupAvatar: boolean;
  isEmojiOnly: boolean;
  isRtl: boolean;
  lines: MeasuredLine[];
  bubbleX: number;
  bubbleY: number;
  bubbleW: number;
  bubbleH: number;
  y: number;
  height: number;
  reactions: { type: ReactionType; byMe: boolean }[];
  receiptLabel?: string;
}

export interface RenderableSystemBlock {
  kind: 'system';
  item: Extract<ScriptItem, { kind: 'system' }>;
  y: number;
  height: number;
}

export type RenderableBlock = RenderableMessageBlock | RenderableSystemBlock;

export interface ComputedChatLayout {
  blocks: RenderableBlock[];
  totalContentHeight: number;
  contentWidth: number;
}

const RTL_REGEX = /[\u0591-\u07FF\uFB1D-\uFDFD\uFE70-\uFEFC]/;
const URL_REGEX = /(https?:\/\/[^\s]+|www\.[^\s]+)/gi;
const EMOJI_SEGMENT_REGEX = /\p{Extended_Pictographic}/u;

export function isRtlText(text: string): boolean {
  return RTL_REGEX.test(text);
}

/**
 * Returns true if the message contains 1-3 emoji characters and no other visible text.
 */
export function isEmojiOnlyText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (/[A-Za-z0-9\p{L}\p{N}]/u.test(trimmed)) return false;

  // Strip variation selectors, ZWJ, skin tones, and whitespace
  const withoutJoiners = trimmed.replace(/[\s\uFE0F\u200D\u{1F3FB}-\u{1F3FF}]/gu, '');
  if (!withoutJoiners) return false;

  const segments =
    typeof Intl !== 'undefined' && 'Segmenter' in Intl
      ? Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(trimmed))
          .map((s) => s.segment.trim())
          .filter(Boolean)
      : Array.from(withoutJoiners);

  if (segments.length < 1 || segments.length > 3) return false;
  return segments.every((seg) => EMOJI_SEGMENT_REGEX.test(seg));
}

function splitTextIntoTokens(text: string): { text: string; isLink: boolean }[] {
  const out: { text: string; isLink: boolean }[] = [];
  let lastIndex = 0;
  URL_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = URL_REGEX.exec(text)) !== null) {
    if (match.index > lastIndex) {
      out.push({ text: text.slice(lastIndex, match.index), isLink: false });
    }
    out.push({ text: match[0], isLink: true });
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    out.push({ text: text.slice(lastIndex), isLink: false });
  }
  return out;
}

function wrapTextToLines(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  text: string,
  maxTextWidth: number
): MeasuredLine[] {
  const paragraphs = text.split('\n');
  const lines: MeasuredLine[] = [];

  for (const para of paragraphs) {
    const rtl = isRtlText(para);
    if (!para) {
      lines.push({ text: '', width: 0, isRtl: rtl, tokens: [] });
      continue;
    }

    const words = para.split(/(\s+)/);
    let currentLine = '';

    const pushLine = (raw: string) => {
      const cleaned = raw.replace(/\s+$/g, '');
      const width = ctx.measureText(cleaned).width;
      const rawTokens = splitTextIntoTokens(cleaned);
      const tokens: MeasuredToken[] = [];
      let cursor = 0;
      for (const t of rawTokens) {
        const w = ctx.measureText(t.text).width;
        tokens.push({ text: t.text, x: cursor, width: w, isLink: t.isLink });
        cursor += w;
      }
      lines.push({ text: cleaned, width, isRtl: rtl, tokens });
    };

    for (const part of words) {
      const candidate = currentLine + part;
      if (ctx.measureText(candidate).width <= maxTextWidth || currentLine === '') {
        if (ctx.measureText(part).width > maxTextWidth && currentLine === '') {
          // Break unusually long word/URL by grapheme/character
          let chunk = '';
          for (const ch of Array.from(part)) {
            if (ctx.measureText(chunk + ch).width > maxTextWidth && chunk.length > 0) {
              pushLine(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          currentLine = chunk;
        } else {
          currentLine = candidate;
        }
      } else {
        pushLine(currentLine);
        currentLine = part.replace(/^\s+/g, '');
      }
    }

    if (currentLine.length > 0) {
      pushLine(currentLine);
    }
  }

  return lines.length > 0 ? lines : [{ text: '', width: 0, isRtl: false, tokens: [] }];
}

// Fast O(1) reference cache keyed by ChatScript object + theme suffix (avoids JSON.stringify per frame),
// with a bounded string-key fallback for cloned equivalent scripts.
let scriptRefCache = new WeakMap<ChatScript, Map<string, ComputedChatLayout>>();
const layoutCache = new Map<string, ComputedChatLayout>();

export function clearLayoutCache(): void {
  scriptRefCache = new WeakMap();
  layoutCache.clear();
}

export function computeChatLayout(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  script: ChatScript,
  metrics: MessageThemeMetrics,
  cacheKeySuffix: string
): ComputedChatLayout {
  const refBucket = scriptRefCache.get(script);
  const refHit = refBucket?.get(cacheKeySuffix);
  if (refHit) return refHit;

  const key = `${cacheKeySuffix}|${JSON.stringify(script)}`;
  const cached = layoutCache.get(key);
  if (cached) {
    let bucket = scriptRefCache.get(script);
    if (!bucket) {
      bucket = new Map();
      scriptRefCache.set(script, bucket);
    }
    bucket.set(cacheKeySuffix, cached);
    return cached;
  }

  const peopleById = new Map(script.people.map((p) => [p.id, p]));
  const screenW = metrics.screenWidthPt;
  const isGroup = script.chat.type === 'group';

  const maxBubbleW = screenW * metrics.bubbleMaxWidthRatio;
  const maxTextW = maxBubbleW - metrics.bubblePaddingXPt * 2;

  const blocks: RenderableBlock[] = [];
  const messageBlocks: RenderableMessageBlock[] = [];

  // First pass: collect renderable messages & system lines, attach reactions and read receipts
  for (const item of script.timeline) {
    if (item.kind === 'wait') {
      continue;
    }

    if (item.kind === 'system') {
      blocks.push({
        kind: 'system',
        item,
        y: 0,
        height: metrics.systemLineHeightPt + metrics.systemPaddingYPt * 2,
      });
      continue;
    }

    if (item.kind === 'react') {
      let target: RenderableMessageBlock | undefined;
      if (item.to === 'previous') {
        target = messageBlocks[messageBlocks.length - 1];
      } else {
        target = messageBlocks.find((m) => m.item.id === item.to);
      }
      if (target) {
        const reactor = peopleById.get(item.by);
        target.reactions.push({
          type: item.react,
          byMe: Boolean(reactor?.isMe),
        });
      }
      continue;
    }

    if (item.kind === 'read') {
      for (let i = messageBlocks.length - 1; i >= 0; i--) {
        if (messageBlocks[i].isMe) {
          messageBlocks[i].receiptLabel = item.read ? item.label ?? 'Read' : item.label ?? 'Delivered';
          break;
        }
      }
      continue;
    }

    const person = peopleById.get(item.from);
    if (!person) continue;

    const isMe = Boolean(person.isMe);
    const emojiOnly = item.kind === 'text' ? isEmojiOnlyText(item.text) : false;

    let lines: MeasuredLine[] = [];
    let bubbleW = 0;
    let bubbleH = 0;

    if (item.kind === 'text') {
      if (emojiOnly) {
        ctx.font = `400 ${metrics.emojiOnlyFontSizePt}px ${metrics.fontFamily}`;
        const w = ctx.measureText(item.text.trim()).width;
        lines = [{ text: item.text.trim(), width: w, isRtl: false, tokens: [] }];
        bubbleW = w;
        bubbleH = metrics.emojiOnlyFontSizePt * 1.1;
      } else {
        ctx.font = `400 ${metrics.bodyFontSizePt}px ${metrics.fontFamily}`;
        lines = wrapTextToLines(ctx, item.text, maxTextW);
        const maxLineW = lines.reduce((acc, l) => Math.max(acc, l.width), 0);
        bubbleW = Math.max(36, Math.ceil(maxLineW + metrics.bubblePaddingXPt * 2));
        bubbleH = Math.ceil(lines.length * metrics.bodyLineHeightPt + metrics.bubblePaddingYPt * 2);
      }
    } else {
      bubbleW = metrics.imageBubbleMaxWidthPt;
      bubbleH = metrics.imageBubbleDefaultHeightPt;
    }

    const msgBlock: RenderableMessageBlock = {
      kind: 'message',
      item,
      person,
      isMe,
      isFirstInRun: true,
      isLastInRun: true,
      showSenderName: false,
      showGroupAvatar: false,
      isEmojiOnly: emojiOnly,
      isRtl: item.kind === 'text' ? isRtlText(item.text) : false,
      lines,
      bubbleX: 0,
      bubbleY: 0,
      bubbleW,
      bubbleH,
      y: 0,
      height: bubbleH,
      reactions: [],
    };

    blocks.push(msgBlock);
    messageBlocks.push(msgBlock);
  }

  // Second pass: determine consecutive runs (tails only on last bubble of a run)
  for (let i = 0; i < blocks.length; i++) {
    const curr = blocks[i];
    if (curr.kind !== 'message') continue;

    const prev = i > 0 ? blocks[i - 1] : null;
    const next = i < blocks.length - 1 ? blocks[i + 1] : null;

    const sameAsPrev =
      prev?.kind === 'message' && prev.person.id === curr.person.id && !curr.isEmojiOnly && !prev.isEmojiOnly;
    const sameAsNext =
      next?.kind === 'message' && next.person.id === curr.person.id && !curr.isEmojiOnly && !next.isEmojiOnly;

    curr.isFirstInRun = !sameAsPrev;
    curr.isLastInRun = !sameAsNext;
    curr.showSenderName = isGroup && !curr.isMe && curr.isFirstInRun;
    curr.showGroupAvatar = isGroup && !curr.isMe && curr.isLastInRun;
  }

  // Third pass: assign Y coordinates
  let cursorY = 12;
  const incomingLeftX = isGroup
    ? metrics.sidePaddingPt + metrics.groupAvatarSizePt + metrics.groupAvatarGapPt
    : metrics.sidePaddingPt;

  for (let i = 0; i < blocks.length; i++) {
    const curr = blocks[i];
    const prev = i > 0 ? blocks[i - 1] : null;

    if (curr.kind === 'system') {
      if (prev) cursorY += 4;
      curr.y = cursorY;
      cursorY += curr.height;
      continue;
    }

    if (prev && prev.kind === 'message') {
      cursorY += curr.isFirstInRun ? metrics.senderGapPt : metrics.runGapPt;
    }

    const extraTop = curr.showSenderName
      ? metrics.groupSenderNameFontSizePt + metrics.groupSenderNameMarginBottomPt
      : 0;

    const extraBottom = curr.receiptLabel
      ? metrics.receiptFontSizePt + metrics.receiptMarginTopPt + 2
      : 0;

    curr.y = cursorY;
    curr.bubbleY = cursorY + extraTop;
    curr.bubbleX = curr.isMe
      ? screenW - metrics.sidePaddingPt - curr.bubbleW
      : incomingLeftX;
    curr.height = extraTop + curr.bubbleH + extraBottom;
    cursorY += curr.height;
  }

  cursorY += 12;

  const result: ComputedChatLayout = {
    blocks,
    totalContentHeight: cursorY,
    contentWidth: screenW,
  };

  if (layoutCache.size > 40) {
    const firstKey = layoutCache.keys().next().value;
    if (firstKey !== undefined) layoutCache.delete(firstKey);
  }
  layoutCache.set(key, result);
  let bucket = scriptRefCache.get(script);
  if (!bucket) {
    bucket = new Map();
    scriptRefCache.set(script, bucket);
  }
  bucket.set(cacheKeySuffix, result);
  return result;
}
