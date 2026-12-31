import { motion, useInView, useReducedMotion } from 'framer-motion';
import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight } from '@phosphor-icons/react';
import { CANVAS_DIMENSIONS } from '../../config/app.ts';
import { compileTimeline, type CompiledTimeline } from '../../engine/compiler.ts';
import { renderFrame } from '../../engine/renderFrame.ts';
import { createDefaultSettings, createDefaultTimeline } from '../../lib/schemas.ts';
import { APP_BASE_URL, assetUrl, routeUrl } from '../../lib/paths.ts';
import { APPLE_MESSAGES_THEME } from '../../themes/appleMessages.ts';
import type { ChatScript, ProjectRecord, ScriptItem } from '../../types/project.ts';
import { HeroShowcase } from './HeroShowcase.tsx';
import { MarketingFooter } from './MarketingFooter.tsx';

function messageItem(
  id: string,
  from: string,
  text: string,
  typing: number,
  hold = 0.35
): ScriptItem {
  return { id, kind: 'text', from, text, typing, hold, sfx: false };
}

const PEOPLE = [
  { id: 'me', name: 'alex', isMe: true },
  { id: 'sam', name: 'sam' },
];

const STORY_SCRIPT: ChatScript = {
  chat: { title: 'sam', type: 'direct' },
  people: PEOPLE,
  timeline: [
    messageItem('story-1', 'sam', 'how are you posting 3 a day?', 0.8, 0.45),
    messageItem('story-2', 'me', 'i just paste the chat', 0.65, 0.45),
    messageItem('story-3', 'sam', 'wait and the voices?', 0.75, 0.45),
    messageItem('story-4', 'me', 'it reads them for me', 0.65, 0.45),
    messageItem('story-5', 'sam', 'subtitles??', 0.6, 0.45),
    messageItem('story-6', 'me', 'already on there 😌', 0.7, 0.65),
    messageItem('story-7', 'sam', 'ok send the link', 0.6, 0.45),
  ],
};

const SCENE_SCRIPT: ChatScript = {
  chat: { title: 'sam', type: 'direct' },
  people: PEOPLE,
  timeline: [
    messageItem('scene-1', 'sam', 'did you eat my leftovers', 0.65),
    messageItem('scene-2', 'me', 'define eat', 0.55, 0.4),
    { id: 'scene-wait', kind: 'wait', wait: 1.1 },
    messageItem('scene-3', 'sam', 'alex.', 1.5),
    messageItem('scene-4', 'me', 'they were lonely', 0.6),
    { id: 'scene-reaction', kind: 'react', react: 'laugh', by: 'sam', to: 'previous' },
    messageItem('scene-5', 'sam', 'you owe me dinner', 0.75),
    messageItem('scene-6', 'me', 'is this a date 👀', 0.7, 0.45),
  ],
};

function createDemoProject(script: ChatScript, title: string): ProjectRecord {
  const settings = createDefaultSettings();
  settings.chatTheme = 'dark';
  settings.displayMode = 'full';
  settings.backgroundColor = '#0B0B0C';
  settings.statusBarTime = '9:41';
  settings.showKeyboard = false;

  return {
    id: `marketing-${title}`,
    user_id: 'marketing-preview',
    title,
    script,
    settings,
    timeline: createDefaultTimeline(),
    thumbnail_path: null,
    schema_version: 1,
    created_at: '',
    updated_at: '',
  };
}

const STORY_PROJECT = createDemoProject(STORY_SCRIPT, 'story-demo');
const SCENE_PROJECT = createDemoProject(SCENE_SCRIPT, 'scene-demo');
const STORY_TIMELINE = compileTimeline(STORY_SCRIPT);
const SCENE_TIMELINE = compileTimeline(SCENE_SCRIPT);
const DEMO_DURATION = SCENE_TIMELINE.durationSeconds;

function formatSceneItem(item: ScriptItem): string {
  if (item.kind === 'text') {
    return JSON.stringify({ from: item.from, text: item.text, typing: item.typing });
  }
  if (item.kind === 'image') {
    return JSON.stringify({ from: item.from, image: item.image, typing: item.typing });
  }
  if (item.kind === 'wait') return JSON.stringify({ wait: item.wait });
  if (item.kind === 'system') return JSON.stringify({ system: item.system });
  if (item.kind === 'react') {
    return JSON.stringify({ react: item.react, by: item.by, to: item.to });
  }
  return JSON.stringify({ read: item.read, by: item.by, label: item.label });
}

const SCENE_CODE = [
  { text: '{' },
  { text: `  "chat": ${JSON.stringify(SCENE_SCRIPT.chat)},` },
  { text: '  "people": [' },
  ...SCENE_SCRIPT.people.map((person, index) => ({
    text: `    ${JSON.stringify(person)}${index < SCENE_SCRIPT.people.length - 1 ? ',' : ''}`,
  })),
  { text: '  ],' },
  { text: '  "timeline": [', itemId: 'timeline' },
  ...SCENE_SCRIPT.timeline.map((item, index) => ({
    text: `    ${formatSceneItem(item)}${index < SCENE_SCRIPT.timeline.length - 1 ? ',' : ''}`,
    itemId: item.id,
  })),
  { text: '  ]' },
  { text: '}' },
];

const DARK_MESSAGE_PALETTE = APPLE_MESSAGES_THEME.palettes.dark;
const MESSAGE_METRICS = APPLE_MESSAGES_THEME.metrics;
const LANDING_MESSAGE_THEME = {
  ...APPLE_MESSAGES_THEME,
  palettes: {
    ...APPLE_MESSAGES_THEME.palettes,
    dark: {
      ...APPLE_MESSAGES_THEME.palettes.dark,
      background: '#0B0B0C',
      headerBg: '#0B0B0C',
      inputBarBg: '#0B0B0C',
      inputFieldBg: '#0B0B0C',
    },
  },
};

type BubbleSide = 'incoming' | 'outgoing';

function EditorMessageBubble({
  text,
  side,
  scale = 1,
  reaction,
}: {
  text: string;
  side: BubbleSide;
  scale?: number;
  reaction?: string;
}) {
  const outgoing = side === 'outgoing';
  const backgroundColor = outgoing
    ? DARK_MESSAGE_PALETTE.outgoingBubble
    : DARK_MESSAGE_PALETTE.incomingBubble;
  const radius = MESSAGE_METRICS.bubbleRadiusPt * scale;

  return (
    <span className="relative inline-flex max-w-full">
      <span
        className="relative z-[1] block max-w-full"
        style={{
          backgroundColor,
          color: outgoing ? DARK_MESSAGE_PALETTE.outgoingText : DARK_MESSAGE_PALETTE.incomingText,
          borderRadius: outgoing
            ? `${radius}px ${radius}px 3px ${radius}px`
            : `${radius}px ${radius}px ${radius}px 3px`,
          padding: `${MESSAGE_METRICS.bubblePaddingYPt * scale}px ${MESSAGE_METRICS.bubblePaddingXPt * scale}px`,
          fontFamily: MESSAGE_METRICS.fontFamily,
          fontSize: `${MESSAGE_METRICS.bodyFontSizePt * scale}px`,
          lineHeight: `${MESSAGE_METRICS.bodyLineHeightPt * scale}px`,
        }}
      >
        {text}
      </span>
      {reaction && (
        <motion.span
          initial={{ scale: 0.35, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 420, damping: 18 }}
          className={`absolute -top-3 z-10 inline-flex items-center justify-center rounded-full ${
            outgoing ? '-left-2' : '-right-2'
          }`}
          style={{
            width: `${MESSAGE_METRICS.tapbackSizePt * scale}px`,
            height: `${MESSAGE_METRICS.tapbackSizePt * scale}px`,
            backgroundColor: DARK_MESSAGE_PALETTE.tapbackBg,
            border: `1px solid ${DARK_MESSAGE_PALETTE.tapbackBorder}`,
            color: DARK_MESSAGE_PALETTE.tapbackText,
            fontSize: `${MESSAGE_METRICS.bodyFontSizePt * scale * 0.8}px`,
          }}
        >
          {reaction}
        </motion.span>
      )}
      <span
        aria-hidden="true"
        className="absolute bottom-[1px] z-0"
        style={{
          backgroundColor,
          width: `${MESSAGE_METRICS.bubbleTailWidthPt * scale}px`,
          height: `${MESSAGE_METRICS.bubbleTailHeightPt * scale}px`,
          right: outgoing ? `${-MESSAGE_METRICS.bubbleTailWidthPt * scale * 0.65}px` : undefined,
          left: outgoing ? undefined : `${-MESSAGE_METRICS.bubbleTailWidthPt * scale * 0.65}px`,
          clipPath: outgoing
            ? 'polygon(0 0, 100% 100%, 0 100%)'
            : 'polygon(0 100%, 100% 100%, 100% 0)',
        }}
      />
    </span>
  );
}

function FeatureIntro() {
  const sectionRef = useRef<HTMLElement>(null);
  const inView = useInView(sectionRef, {
    amount: 0.5,
    margin: '0px 0px -12% 0px',
  });
  const reduceMotion = useReducedMotion();
  const [hasEntered, setHasEntered] = useState(false);

  useEffect(() => {
    if (inView) setHasEntered(true);
  }, [inView]);

  const features = [
    { title: 'paste', description: 'your story, as a script.' },
    { title: 'listen', description: 'every person gets a voice.' },
    { title: 'post', description: 'vertical mp4, ready to upload.' },
  ];
  const pasteLines = [
    { width: 30, marginLeft: 0, color: '#8E8E93' },
    { width: 80, marginLeft: 18, color: '#0A84FF' },
    { width: 64, marginLeft: 18, color: '#48484A' },
    { width: 88, marginLeft: 18, color: '#0A84FF' },
    { width: 52, marginLeft: 18, color: '#48484A' },
    { width: 22, marginLeft: 0, color: '#8E8E93' },
  ];
  const waveformHeights = [24, 44, 72, 52, 90, 60, 34, 78, 104, 56, 38, 76, 48, 26];

  return (
    <section
      ref={sectionRef}
      className="mx-auto grid w-full max-w-[1080px] gap-x-10 gap-y-14 py-16 sm:grid-cols-3 sm:py-20"
    >
      {features.map((feature, index) => (
        <motion.div
          key={feature.title}
          initial={false}
          animate={{ opacity: hasEntered ? 1 : 0, y: hasEntered ? 0 : 18 }}
          transition={{ duration: 0.45, delay: index * 0.08 }}
          className="flex flex-col items-center gap-[14px] text-center"
        >
          <div
            className="mx-auto flex h-[220px] w-full max-w-[300px] flex-col items-center justify-center gap-3"
            aria-hidden="true"
          >
            {index === 0 && (
              <div className="mx-auto flex w-full max-w-[240px] flex-col gap-3">
                {pasteLines.map((line, lineIndex) => (
                  <motion.span
                    key={lineIndex}
                    animate={
                      inView && !reduceMotion
                        ? { scaleX: [0, 1, 1, 1], opacity: [1, 1, 1, 0] }
                        : { scaleX: 1, opacity: 1 }
                    }
                    transition={
                      inView && !reduceMotion
                        ? {
                            duration: 5,
                            delay: lineIndex * 0.25,
                            repeat: Infinity,
                            ease: [0.25, 0.1, 0.25, 1],
                            times: [0, 0.15, 0.9, 1],
                          }
                        : { duration: 0.2 }
                    }
                    className="h-[12px] rounded-[6px]"
                    style={{
                      width: `${line.width}%`,
                      marginLeft: `${line.marginLeft}px`,
                      transformOrigin: 'left',
                      backgroundColor: line.color,
                    }}
                  />
                ))}
              </div>
            )}
            {index === 1 && (
              <div className="flex h-[140px] items-center justify-center gap-[7px]">
                {waveformHeights.map((height, barIndex) => (
                  <motion.span
                    key={barIndex}
                    animate={
                      inView && !reduceMotion
                        ? { scaleY: [1, 0.3, 1] }
                        : { scaleY: 1 }
                    }
                    transition={{
                      duration: 0.9,
                      repeat: inView && !reduceMotion ? Infinity : 0,
                      ease: 'easeInOut',
                      delay: -barIndex * 0.11,
                    }}
                    className="w-[8px] origin-center rounded-[4px] bg-[#F2F2F3]"
                    style={{ height: `${height}px`, transformOrigin: 'center' }}
                  />
                ))}
              </div>
            )}
            {index === 2 && (
              <div className="flex h-[164px] w-[96px] flex-col justify-center gap-2 rounded-[14px] bg-[#1C1C1F] p-[10px]">
                <div className="flex flex-col gap-2">
                  <span className="h-[14px] w-[70%] rounded-[8px] bg-[#48484A]" />
                  <span className="ml-auto h-[14px] w-[60%] rounded-[8px] bg-[#0A84FF]" />
                  <span className="h-[14px] w-[50%] rounded-[8px] bg-[#48484A]" />
                </div>
                <div className="h-[8px] w-full overflow-hidden rounded-[4px] bg-[#232327]">
                  <motion.span
                    animate={
                      inView && !reduceMotion
                        ? { width: ['0%', '100%', '100%'] }
                        : { width: '100%' }
                    }
                    transition={
                      inView && !reduceMotion
                        ? {
                            duration: 3.5,
                            repeat: Infinity,
                            ease: 'easeInOut',
                            times: [0, 0.75, 1],
                          }
                        : { duration: 0.2 }
                    }
                    className="block h-[8px] rounded-full bg-[#F2F2F3]"
                  />
                </div>
              </div>
            )}
          </div>
          <h2 className="text-[30px] font-medium tracking-[-0.035em] text-white sm:text-[36px]">
            {feature.title}
          </h2>
          <p className="text-[15px] leading-[1.6] text-[#8E8E93] sm:text-[17px]">
            {feature.description}
          </p>
        </motion.div>
      ))}
    </section>
  );
}

const PREVIEW_WIDTH = Math.round(CANVAS_DIMENSIONS.width / 2);
const PREVIEW_HEIGHT = Math.round(CANVAS_DIMENSIONS.height / 2);
const PREVIEW_SCALE = PREVIEW_WIDTH / MESSAGE_METRICS.screenWidthPt;
const PREVIEW_HEADER_HEIGHT = MESSAGE_METRICS.headerHeightPt + 20;
const PREVIEW_BODY_HEIGHT =
  PREVIEW_HEIGHT / PREVIEW_SCALE -
  PREVIEW_HEADER_HEIGHT -
  MESSAGE_METRICS.inputBarHeightPt;
const PREVIEW_CROP_Y = Math.round(PREVIEW_HEADER_HEIGHT * PREVIEW_SCALE);
const PREVIEW_CROP_HEIGHT = Math.ceil(PREVIEW_BODY_HEIGHT * PREVIEW_SCALE);

function useDemoPlayhead(inView: boolean, durationSeconds: number, reduceMotion: boolean) {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (!inView || reduceMotion) {
      if (!inView) setElapsed(0);
      return;
    }

    const startedAt = performance.now();
    const interval = window.setInterval(() => {
      setElapsed(((performance.now() - startedAt) / 1000) % durationSeconds);
    }, 1000 / 24);

    return () => window.clearInterval(interval);
  }, [durationSeconds, inView, reduceMotion]);

  return reduceMotion ? durationSeconds : elapsed;
}

function EditorConversationCanvas({
  project,
  compiled,
  timeSeconds,
  showAllSettled,
  transparentBackground = false,
  label,
  className,
}: {
  project: ProjectRecord;
  compiled: CompiledTimeline;
  timeSeconds: number;
  showAllSettled: boolean;
  transparentBackground?: boolean;
  label: string;
  className: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sourceCanvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let sourceCanvas = sourceCanvasRef.current;
    if (!sourceCanvas) {
      sourceCanvas = document.createElement('canvas');
      sourceCanvasRef.current = sourceCanvas;
    }
    if (sourceCanvas.width !== PREVIEW_WIDTH || sourceCanvas.height !== PREVIEW_HEIGHT) {
      sourceCanvas.width = PREVIEW_WIDTH;
      sourceCanvas.height = PREVIEW_HEIGHT;
    }

    if (canvas.width !== PREVIEW_WIDTH || canvas.height !== PREVIEW_CROP_HEIGHT) {
      canvas.width = PREVIEW_WIDTH;
      canvas.height = PREVIEW_CROP_HEIGHT;
    }

    const sourceContext = sourceCanvas.getContext('2d');
    const context = canvas.getContext('2d');
    if (!sourceContext || !context) return;

    renderFrame(project, timeSeconds, sourceContext, {
      width: PREVIEW_WIDTH,
      height: PREVIEW_HEIGHT,
      compiled,
      theme: LANDING_MESSAGE_THEME,
      showAllSettled,
      showReceipts: false,
      transparentBackground,
    });
    context.clearRect(0, 0, PREVIEW_WIDTH, PREVIEW_CROP_HEIGHT);
    context.drawImage(
      sourceCanvas,
      0,
      PREVIEW_CROP_Y,
      PREVIEW_WIDTH,
      PREVIEW_CROP_HEIGHT,
      0,
      0,
      PREVIEW_WIDTH,
      PREVIEW_CROP_HEIGHT
    );
  }, [compiled, project, showAllSettled, timeSeconds, transparentBackground]);

  return <canvas ref={canvasRef} role="img" aria-label={label} className={className} />;
}

function ScrollConversation() {
  const sectionRef = useRef<HTMLElement>(null);
  const inView = useInView(sectionRef, {
    amount: 0.5,
    margin: '0px 0px -14% 0px',
  });
  const reduceMotion = useReducedMotion() ?? false;
  const timeSeconds = useDemoPlayhead(inView, STORY_TIMELINE.durationSeconds, reduceMotion);

  return (
    <section ref={sectionRef} className="mx-auto w-full max-w-[660px] py-14 sm:py-20">
      <motion.h2
        initial={{ opacity: 0, y: 16 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.9, margin: '0px 0px -14% 0px' }}
        transition={{ duration: 0.45 }}
        className="text-center text-[30px] font-medium tracking-[-0.04em] text-white sm:text-[40px]"
      >
        no editing marathon
      </motion.h2>
      <motion.div
        initial={{ opacity: 0, y: 24 }}
        animate={inView ? { opacity: 1, y: 0 } : { opacity: 0, y: 24 }}
        transition={{ duration: reduceMotion ? 0 : 0.6, ease: [0.2, 0.8, 0.2, 1] }}
        className="mt-10 sm:mt-12"
      >
        <EditorConversationCanvas
          project={STORY_PROJECT}
          compiled={STORY_TIMELINE}
          timeSeconds={timeSeconds}
          showAllSettled={reduceMotion}
          label="animated apple messages conversation about creating videos"
          className="mx-auto block h-auto w-full max-w-[460px]"
        />
      </motion.div>
    </section>
  );
}

function AnimatedSceneDemo() {
  const sectionRef = useRef<HTMLDivElement>(null);
  const inView = useInView(sectionRef, {
    amount: 0.55,
    margin: '0px 0px -16% 0px',
  });
  const reduceMotion = useReducedMotion() ?? false;
  const timelineTime = useDemoPlayhead(inView, DEMO_DURATION, reduceMotion);
  let activeItemId = 'timeline';
  for (const event of SCENE_TIMELINE.events) {
    if (timelineTime < event.startTime) break;
    activeItemId = event.itemId;
  }

  return (
    <div ref={sectionRef} className="py-10 sm:py-14">
      <div className="mb-6 max-w-[620px]">
        <h2 className="mt-2 text-[24px] font-medium leading-tight tracking-[-0.035em] text-white sm:text-[32px]">
          text in. drama out.
        </h2>
        <p className="text-[12px] text-[#8E8E93]">too much to write? let ai draft the scene for you.</p>
      </div>

      <div className="grid items-center gap-8 lg:grid-cols-[minmax(0,560px)_330px] lg:justify-center lg:gap-12">
        <div className="min-w-0 max-w-[560px]">
          <pre
            className="whitespace-pre-wrap py-2 font-mono text-[11px] leading-[1.9] normal-case text-[#D6D6DA] sm:text-[12px]"
            aria-label="example scene code"
          >
            {SCENE_CODE.map((line, index) => {
              const lineItemId = 'itemId' in line ? line.itemId : undefined;
              const active = lineItemId === activeItemId;
              return (
              <motion.div
                key={`${index}-${line.text}`}
                initial={false}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: reduceMotion ? 0 : 0.18 }}
                className={`flex min-w-0 rounded-sm ${
                  active ? 'bg-white/[0.06]' : ''
                }`}
              >
                <span
                  className={`mr-4 w-5 select-none text-right ${
                    active ? 'text-[#F2F2F3]' : 'text-[#55555D]'
                  }`}
                  aria-hidden="true"
                >
                  {index + 1}
                </span>
                <code className="min-w-0 break-words">
                  {line.text === '' ? (
                    '\u00a0'
                  ) : (
                    <>
                      {line.text.split(/("(?:[^"]*)")/u).map((part, partIndex) =>
                        part.startsWith('"') ? (
                          <span key={partIndex} className="text-[#A8D6A0]">
                            {part}
                          </span>
                        ) : (
                          <span key={partIndex}>{part}</span>
                        )
                      )}
                    </>
                  )}
                </code>
              </motion.div>
              );
            })}
          </pre>
        </div>

        <EditorConversationCanvas
          project={SCENE_PROJECT}
          compiled={SCENE_TIMELINE}
          timeSeconds={timelineTime}
          showAllSettled={reduceMotion}
          transparentBackground
          label="editor-rendered message animation with typing and reaction"
          className="mx-auto block h-auto w-full max-w-[330px] md:justify-self-end"
        />
      </div>
    </div>
  );
}

export function LandingPage() {
  return (
    <main className="h-full overflow-y-auto bg-[#0B0B0C] lowercase">
      <header className="mx-auto flex h-[68px] max-w-[1160px] items-center justify-between px-5 sm:px-8">
        <a href={APP_BASE_URL} aria-label="sentcut home" className="inline-flex items-center">
          <img
            src={assetUrl('brand/sentcut-logo-white.svg')}
            alt="sentcut"
            className="h-[22px] w-auto"
          />
        </a>
        <a
          href={routeUrl('signin')}
          className="px-2 py-2 text-[13px] text-[#B7B7BC] transition-colors hover:text-white"
        >
          sign in
        </a>
      </header>

      <section className="px-5 pt-12 pb-16 text-center sm:px-8 sm:pt-16 sm:pb-20 md:pt-20 md:pb-24">
        <motion.div
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, ease: [0.2, 0.8, 0.2, 1] }}
          className="mx-auto max-w-[900px]"
        >
          <h1 className="text-[48px] font-semibold leading-[0.98] tracking-[-0.055em] text-[#F5F5F6] sm:text-[72px] md:text-[88px]">
            paste a chat.
            <br />
            get a video.
          </h1>
          <p className="mt-5 text-[15px] text-[#A2A2A8] sm:mt-6 sm:text-[18px]">
            ai reads it out. you post it.
          </p>
          <a
            href={routeUrl('signup')}
            className="mt-7 inline-flex h-[44px] items-center gap-2 rounded-[6px] bg-[#F2F2F3] px-5 text-[13px] font-medium text-[#101012] transition-colors hover:bg-white"
          >
            make your first video
            <ArrowUpRight size={15} weight="bold" />
          </a>
        </motion.div>
        <HeroShowcase />
      </section>

      <FeatureIntro />
      <ScrollConversation />

      <section className="bg-[#141416] px-5 sm:px-8">
        <div className="mx-auto max-w-[980px]">
          <AnimatedSceneDemo />
        </div>
      </section>

      <MarketingFooter showCallToAction />
    </main>
  );
}
