import { useState, useRef, useLayoutEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { UI_EASE } from '../../config/app.ts';

export type TooltipSide = 'top' | 'bottom' | 'left' | 'right';

interface TooltipProps {
  label: string;
  shortcut?: string;
  side?: TooltipSide;
  children: ReactNode;
}

export function Tooltip({ label, shortcut, side = 'bottom', children }: TooltipProps) {
  const triggerRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const timerRef = useRef<number | null>(null);

  const show = () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setOpen(true), 220);
  };

  const hide = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setOpen(false);
  };

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const gap = 6;
    if (side === 'top') {
      setCoords({ top: rect.top - gap, left: rect.left + rect.width / 2 });
    } else if (side === 'bottom') {
      setCoords({ top: rect.bottom + gap, left: rect.left + rect.width / 2 });
    } else if (side === 'right') {
      setCoords({ top: rect.top + rect.height / 2, left: rect.right + gap });
    } else {
      setCoords({ top: rect.top + rect.height / 2, left: rect.left - gap });
    }
  }, [open, side]);

  const transformClass =
    side === 'top'
      ? '-translate-x-1/2 -translate-y-full'
      : side === 'bottom'
      ? '-translate-x-1/2'
      : side === 'right'
      ? '-translate-y-1/2'
      : '-translate-x-full -translate-y-1/2';

  return (
    <div
      ref={triggerRef}
      className="inline-flex shrink-0"
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      onPointerDown={hide}
    >
      {children}
      {createPortal(
        <AnimatePresence>
          {open && (
            <motion.div
              role="tooltip"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.12, ease: UI_EASE }}
              style={{ top: coords.top, left: coords.left }}
              className={`pointer-events-none fixed z-[100] flex items-center gap-2 whitespace-nowrap rounded-[6px] bg-[#1C1C1F] px-2 py-1 text-[11px] font-medium text-[#F2F2F3] ring-1 ring-[#2C2C31] ${transformClass}`}
            >
              <span>{label}</span>
              {shortcut && (
                <span className="tabular-nums text-[10px] text-[#8E8E93]">{shortcut}</span>
              )}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </div>
  );
}
