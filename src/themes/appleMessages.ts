import type { ChatThemeMode } from '../types/project.ts';

export interface MessageThemePalette {
  background: string;
  headerBg: string;
  headerBorder: string;
  headerIcon: string;
  headerTitle: string;
  headerSubtitle: string;
  outgoingBubble: string;
  outgoingBubbleSms: string;
  outgoingText: string;
  outgoingLink: string;
  incomingBubble: string;
  incomingText: string;
  incomingLink: string;
  systemText: string;
  timestampText: string;
  receiptText: string;
  senderNameText: string;
  typingDot: string;
  typingDotActive: string;
  avatarFallbackBg: string;
  avatarFallbackText: string;
  badgeBg: string;
  badgeText: string;
  unreadBadgeBg: string;
  unreadBadgeText: string;
  tapbackBg: string;
  tapbackBorder: string;
  tapbackText: string;
  tapbackSelectedBg: string;
  tapbackSelectedText: string;
  inputBarBg: string;
  inputFieldBg: string;
  inputFieldBorder: string;
  inputPlaceholder: string;
  inputPlusBg: string;
  inputPlusIcon: string;
  inputMicIcon: string;
  sendBtnBg: string;
  sendBtnBgSms: string;
  sendBtnIcon: string;
  statusBarText: string;
  batteryOutline: string;
  batteryFill: string;
  keyboardBg: string;
  keyBg: string;
  keyAltBg: string;
  keyText: string;
  keyShadow: string;
  homeIndicator: string;
}

export interface MessageThemeMetrics {
  /** Base design width in iOS points (iPhone 15 / 16 Pro baseline). */
  screenWidthPt: number;
  /** Font family stack — native Apple system font first, Inter fallback. */
  fontFamily: string;
  /** Status bar */
  statusBarHeightPt: number;
  /** Navigation header */
  headerHeightPt: number;
  headerHeightGroupPt: number;
  headerAvatarSizePt: number;
  headerTitleSizePt: number;
  headerBackStrokePt: number;
  /** Message body typography */
  bodyFontSizePt: number;
  bodyLineHeightPt: number;
  emojiOnlyFontSizePt: number;
  /** Bubbles */
  bubblePaddingXPt: number;
  bubblePaddingYPt: number;
  bubbleRadiusPt: number;
  bubbleMaxWidthRatio: number;
  bubbleTailWidthPt: number;
  bubbleTailHeightPt: number;
  /** Spacing */
  sidePaddingPt: number;
  groupAvatarSizePt: number;
  groupAvatarGapPt: number;
  runGapPt: number;
  senderGapPt: number;
  groupSenderNameFontSizePt: number;
  groupSenderNameMarginBottomPt: number;
  groupSenderNameMarginLeftPt: number;
  /** System lines & receipts */
  systemFontSizePt: number;
  systemLineHeightPt: number;
  systemPaddingYPt: number;
  receiptFontSizePt: number;
  receiptMarginTopPt: number;
  /** Image bubbles */
  imageBubbleMaxWidthPt: number;
  imageBubbleDefaultHeightPt: number;
  imageBubbleRadiusPt: number;
  /** Typing indicator */
  typingBubbleWidthPt: number;
  typingBubbleHeightPt: number;
  typingDotSizePt: number;
  typingDotGapPt: number;
  /** Tapbacks */
  tapbackSizePt: number;
  tapbackOffsetXPt: number;
  tapbackOffsetYPt: number;
  /** Input bar */
  inputBarHeightPt: number;
  inputFieldHeightPt: number;
  inputFieldRadiusPt: number;
  inputFontSizePt: number;
  /** Keyboard */
  keyboardHeightPt: number;
  homeIndicatorAreaHeightPt: number;
  /** Floating card mode */
  cardMaxHeightRatio: number;
  cardPaddingBottomPt: number;
}

export interface MessageTheme {
  id: 'apple-messages';
  metrics: MessageThemeMetrics;
  palettes: Record<ChatThemeMode, MessageThemePalette>;
}

export const APPLE_MESSAGES_THEME: MessageTheme = {
  id: 'apple-messages',
  metrics: {
    screenWidthPt: 393,
    fontFamily:
      '-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "Inter", system-ui, sans-serif',
    statusBarHeightPt: 48,
    headerHeightPt: 86,
    headerHeightGroupPt: 92,
    headerAvatarSizePt: 42,
    headerTitleSizePt: 11.5,
    headerBackStrokePt: 2.3,
    bodyFontSizePt: 17,
    bodyLineHeightPt: 22,
    emojiOnlyFontSizePt: 46,
    bubblePaddingXPt: 12,
    bubblePaddingYPt: 7,
    bubbleRadiusPt: 18,
    bubbleMaxWidthRatio: 0.75,
    bubbleTailWidthPt: 6,
    bubbleTailHeightPt: 14,
    sidePaddingPt: 16,
    groupAvatarSizePt: 28,
    groupAvatarGapPt: 7,
    runGapPt: 2.5,
    senderGapPt: 10,
    groupSenderNameFontSizePt: 11,
    groupSenderNameMarginBottomPt: 3,
    groupSenderNameMarginLeftPt: 12,
    systemFontSizePt: 11,
    systemLineHeightPt: 14,
    systemPaddingYPt: 10,
    receiptFontSizePt: 11,
    receiptMarginTopPt: 3,
    imageBubbleMaxWidthPt: 230,
    imageBubbleDefaultHeightPt: 180,
    imageBubbleRadiusPt: 18,
    typingBubbleWidthPt: 58,
    typingBubbleHeightPt: 35,
    typingDotSizePt: 7.5,
    typingDotGapPt: 5.5,
    tapbackSizePt: 26,
    tapbackOffsetXPt: 12,
    tapbackOffsetYPt: 12,
    inputBarHeightPt: 52,
    inputFieldHeightPt: 36,
    inputFieldRadiusPt: 18,
    inputFontSizePt: 16.5,
    keyboardHeightPt: 264,
    homeIndicatorAreaHeightPt: 24,
    cardMaxHeightRatio: 0.76,
    cardPaddingBottomPt: 14,
  },
  palettes: {
    light: {
      background: '#FFFFFF',
      headerBg: '#F9F9F9',
      headerBorder: '#D1D1D6',
      headerIcon: '#007AFF',
      headerTitle: '#000000',
      headerSubtitle: '#8E8E93',
      outgoingBubble: '#007AFF',
      outgoingBubbleSms: '#34C759',
      outgoingText: '#FFFFFF',
      outgoingLink: '#FFFFFF',
      incomingBubble: '#E9E9EB',
      incomingText: '#000000',
      incomingLink: '#007AFF',
      systemText: '#8E8E93',
      timestampText: '#8E8E93',
      receiptText: '#8E8E93',
      senderNameText: '#8E8E93',
      typingDot: '#B4B4B8',
      typingDotActive: '#7A7A80',
      avatarFallbackBg: '#9CA3AF',
      avatarFallbackText: '#FFFFFF',
      badgeBg: '#E9E9EB',
      badgeText: '#000000',
      unreadBadgeBg: '#007AFF',
      unreadBadgeText: '#FFFFFF',
      tapbackBg: '#E9E9EB',
      tapbackBorder: '#FFFFFF',
      tapbackText: '#8E8E93',
      tapbackSelectedBg: '#007AFF',
      tapbackSelectedText: '#FFFFFF',
      inputBarBg: '#FFFFFF',
      inputFieldBg: '#FFFFFF',
      inputFieldBorder: '#C8C8CC',
      inputPlaceholder: '#8E8E93',
      inputPlusBg: '#E9E9EB',
      inputPlusIcon: '#5C5C60',
      inputMicIcon: '#8E8E93',
      sendBtnBg: '#007AFF',
      sendBtnBgSms: '#34C759',
      sendBtnIcon: '#FFFFFF',
      statusBarText: '#000000',
      batteryOutline: 'rgba(0,0,0,0.35)',
      batteryFill: '#000000',
      keyboardBg: '#D1D3D9',
      keyBg: '#FFFFFF',
      keyAltBg: '#ACB3BF',
      keyText: '#000000',
      keyShadow: 'rgba(0,0,0,0.28)',
      homeIndicator: '#000000',
    },
    dark: {
      background: '#000000',
      headerBg: '#161618',
      headerBorder: '#2C2C2E',
      headerIcon: '#0A84FF',
      headerTitle: '#FFFFFF',
      headerSubtitle: '#8E8E93',
      outgoingBubble: '#0A84FF',
      outgoingBubbleSms: '#30D158',
      outgoingText: '#FFFFFF',
      outgoingLink: '#FFFFFF',
      incomingBubble: '#26252A',
      incomingText: '#FFFFFF',
      incomingLink: '#409CFF',
      systemText: '#8E8E93',
      timestampText: '#8E8E93',
      receiptText: '#8E8E93',
      senderNameText: '#8E8E93',
      typingDot: '#5C5C62',
      typingDotActive: '#A0A0A6',
      avatarFallbackBg: '#48484A',
      avatarFallbackText: '#FFFFFF',
      badgeBg: '#26252A',
      badgeText: '#FFFFFF',
      unreadBadgeBg: '#0A84FF',
      unreadBadgeText: '#FFFFFF',
      tapbackBg: '#3A3A3C',
      tapbackBorder: '#000000',
      tapbackText: '#AEAEB2',
      tapbackSelectedBg: '#0A84FF',
      tapbackSelectedText: '#FFFFFF',
      inputBarBg: '#000000',
      inputFieldBg: '#000000',
      inputFieldBorder: '#3A3A3C',
      inputPlaceholder: '#8E8E93',
      inputPlusBg: '#2C2C2E',
      inputPlusIcon: '#C7C7CC',
      inputMicIcon: '#8E8E93',
      sendBtnBg: '#0A84FF',
      sendBtnBgSms: '#30D158',
      sendBtnIcon: '#FFFFFF',
      statusBarText: '#FFFFFF',
      batteryOutline: 'rgba(255,255,255,0.4)',
      batteryFill: '#FFFFFF',
      keyboardBg: '#1C1C1E',
      keyBg: '#4A4A4C',
      keyAltBg: '#2C2C2E',
      keyText: '#FFFFFF',
      keyShadow: 'rgba(0,0,0,0.45)',
      homeIndicator: '#FFFFFF',
    },
  },
};

export function isApplePlatform(): boolean {
  if (typeof navigator === 'undefined') return true;
  const ua = navigator.userAgent || '';
  const platform = navigator.platform || '';
  return /Mac|iPhone|iPad|iPod/i.test(platform) || /Mac OS X|iOS/i.test(ua);
}
