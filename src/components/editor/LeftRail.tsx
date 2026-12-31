import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ChatCircleText,
  ClockCounterClockwise,
  Code,
  FolderSimple,
  Microphone,
  SlidersHorizontal,
  SpeakerHigh,
} from '@phosphor-icons/react';
import { UI_EASE } from '../../config/app.ts';
import { useLayoutStore } from '../../store/layoutStore.ts';
import type { LeftRailTab } from '../../types/project.ts';
import { Tooltip } from '../ui/Tooltip.tsx';

interface RailItem {
  id: LeftRailTab;
  label: string;
  compactLabel?: string;
  icon: typeof SlidersHorizontal;
}

const PRIMARY_ITEMS: readonly RailItem[] = [
  { id: 'script', label: 'Script', icon: Code },
  { id: 'chat-style', label: 'Chat style', icon: ChatCircleText },
  { id: 'media', label: 'Media', icon: FolderSimple },
  { id: 'voices', label: 'Voices', icon: Microphone },
  { id: 'audio', label: 'Audio', icon: SpeakerHigh },
];

const UTILITY_ITEMS: readonly RailItem[] = [
  {
    id: 'project',
    label: 'Project settings',
    compactLabel: 'Project',
    icon: SlidersHorizontal,
  },
  { id: 'history', label: 'History', icon: ClockCounterClockwise },
];

function RailButton({
  item,
  compact = false,
  isActive,
  isHovered,
  suppressHover,
  onHoverChange,
  onClick,
  onActiveArrived,
}: {
  item: RailItem;
  compact?: boolean;
  isActive: boolean;
  isHovered: boolean;
  suppressHover: boolean;
  onHoverChange: (hovered: boolean) => void;
  onClick: () => void;
  onActiveArrived: () => void;
}) {
  const Icon = item.icon;
  const showHoverBg = !isActive && isHovered && !suppressHover;

  return (
    <Tooltip label={item.label} side="right">
      <motion.button
        type="button"
        aria-label={item.label}
        aria-pressed={isActive}
        whileTap={{ scale: 0.96 }}
        transition={{ duration: 0.12, ease: UI_EASE }}
        onPointerEnter={() => onHoverChange(true)}
        onPointerLeave={() => onHoverChange(false)}
        onClick={onClick}
        className={`relative flex items-center justify-center rounded-[6px] transition-colors duration-[120ms] ${
          compact
            ? 'h-[40px] w-full flex-col gap-0.5 px-0.5'
            : 'h-[32px] w-[32px]'
        } ${
          isActive || showHoverBg ? 'text-[#F2F2F3]' : 'text-[#8E8E93]'
        }`}
      >
        <AnimatePresence>
          {showHoverBg && (
            <motion.span
              aria-hidden="true"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.12, ease: UI_EASE }}
              className="pointer-events-none absolute inset-0 rounded-[6px] bg-white/[0.06]"
            />
          )}
        </AnimatePresence>

        {isActive && (
          <motion.span
            layoutId={compact ? 'left-rail-active-mobile' : 'left-rail-active'}
            transition={{ duration: 0.22, ease: UI_EASE }}
            onLayoutAnimationComplete={onActiveArrived}
            className="pointer-events-none absolute inset-0 rounded-[6px] bg-[#252529]"
          />
        )}

        <Icon size={compact ? 15 : 16} className="relative z-10" />
        {compact && (
          <span className="relative z-10 whitespace-nowrap text-[9px] font-medium">
            {item.compactLabel ?? item.label}
          </span>
        )}
      </motion.button>
    </Tooltip>
  );
}

export function LeftRail({ compact = false }: { compact?: boolean }) {
  const activeLeftTab = useLayoutStore((s) => s.activeLeftTab);
  const leftPanelOpen = useLayoutStore((s) => s.leftPanelOpen);
  const setActiveLeftTab = useLayoutStore((s) => s.setActiveLeftTab);

  const [hoveredId, setHoveredId] = useState<LeftRailTab | null>(null);
  const [transitioning, setTransitioning] = useState(false);
  const [clickedId, setClickedId] = useState<LeftRailTab | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleSelect = (id: LeftRailTab) => {
    setClickedId(id);
    setTransitioning(true);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setTransitioning(false);
      setClickedId(null);
      timerRef.current = null;
    }, 260);
    setActiveLeftTab(id);
  };

  const handleActiveArrived = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setTransitioning(false);
    setClickedId(null);
  };

  if (compact) {
    return (
      <nav
        aria-label="Project tools"
        className="w-[68px] shrink-0 overflow-y-auto border-r border-[#232327] bg-[#141416] py-1"
      >
        <div className="flex flex-col items-center gap-1 px-1">
          {[...PRIMARY_ITEMS, ...UTILITY_ITEMS].map((item) => (
            <RailButton
              key={item.id}
              item={item}
              compact
              isActive={activeLeftTab === item.id}
              isHovered={hoveredId === item.id}
              suppressHover={transitioning && clickedId === item.id}
              onHoverChange={(hovered) => {
                if (hovered) setHoveredId(item.id);
                else setHoveredId((curr) => (curr === item.id ? null : curr));
              }}
              onClick={() => handleSelect(item.id)}
              onActiveArrived={handleActiveArrived}
            />
          ))}
        </div>
      </nav>
    );
  }

  return (
    <nav
      aria-label="Editor panels"
      className="flex w-[48px] shrink-0 flex-col items-center border-r border-[#0B0B0C] bg-[#141416] py-2"
    >
      <div className="flex flex-col items-center gap-1">
        {PRIMARY_ITEMS.map((item) => (
          <RailButton
            key={item.id}
            item={item}
            isActive={leftPanelOpen && activeLeftTab === item.id}
            isHovered={hoveredId === item.id}
            suppressHover={transitioning && clickedId === item.id}
            onHoverChange={(hovered) => {
              if (hovered) setHoveredId(item.id);
              else setHoveredId((curr) => (curr === item.id ? null : curr));
            }}
            onClick={() => handleSelect(item.id)}
            onActiveArrived={handleActiveArrived}
          />
        ))}
      </div>

      <div className="mt-auto flex flex-col items-center gap-1 pt-2">
        <span className="mb-1 h-[1px] w-5 bg-[#232327]" aria-hidden="true" />
        {UTILITY_ITEMS.map((item) => (
          <RailButton
            key={item.id}
            item={item}
            isActive={leftPanelOpen && activeLeftTab === item.id}
            isHovered={hoveredId === item.id}
            suppressHover={transitioning && clickedId === item.id}
            onHoverChange={(hovered) => {
              if (hovered) setHoveredId(item.id);
              else setHoveredId((curr) => (curr === item.id ? null : curr));
            }}
            onClick={() => handleSelect(item.id)}
            onActiveArrived={handleActiveArrived}
          />
        ))}
      </div>
    </nav>
  );
}
