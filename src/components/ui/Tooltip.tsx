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
  const tooltipRef = useRef<HTMLDivElement>(null);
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
    if (!open || !triggerRef.current || !tooltipRef.current) return;

    const positionTooltip = () => {
      const trigger = triggerRef.current;
      const tooltip = tooltipRef.current;
      if (!trigger || !tooltip) return;

      const rect = trigger.getBoundingClientRect();
      const width = tooltip.offsetWidth;
      const height = tooltip.offsetHeight;
      const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
      const viewportHeight = window.innerHeight;
      const edge = 8;
      const gap = 8;
      let placement = side;

      if (placement === 'top' && rect.top < height + gap + edge) placement = 'bottom';
      else if (
        placement === 'bottom' &&
        viewportHeight - rect.bottom < height + gap + edge
      ) {
        placement = 'top';
      } else if (placement === 'left' && rect.left < width + gap + edge) {
        placement = 'right';
      } else if (
        placement === 'right' &&
        viewportWidth - rect.right < width + gap + edge
      ) {
        placement = 'left';
      }

      let top: number;
      let left: number;
      if (placement === 'top') {
        top = rect.top - gap - height;
        left = rect.left + (rect.width - width) / 2;
      } else if (placement === 'bottom') {
        top = rect.bottom + gap;
        left = rect.left + (rect.width - width) / 2;
      } else if (placement === 'right') {
        top = rect.top + (rect.height - height) / 2;
        left = rect.right + gap;
      } else {
        top = rect.top + (rect.height - height) / 2;
        left = rect.left - gap - width;
      }

      setCoords({
        top: Math.max(edge, Math.min(top, viewportHeight - height - edge)),
        left: Math.max(edge, Math.min(left, viewportWidth - width - edge)),
      });
    };

    positionTooltip();
    window.addEventListener('resize', positionTooltip);
    window.addEventListener('scroll', positionTooltip, true);
    window.visualViewport?.addEventListener('resize', positionTooltip);
    return () => {
      window.removeEventListener('resize', positionTooltip);
      window.removeEventListener('scroll', positionTooltip, true);
      window.visualViewport?.removeEventListener('resize', positionTooltip);
    };
  }, [open, side, label, shortcut]);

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
              ref={tooltipRef}
              role="tooltip"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.12, ease: UI_EASE }}
              style={{ top: coords.top, left: coords.left }}
              className="pointer-events-none fixed z-[100] flex max-h-[calc(100dvh-16px)] max-w-[calc(100vw-16px)] items-center gap-2 overflow-y-auto whitespace-normal break-words rounded-[6px] bg-[#1C1C1F] px-2 py-1 text-[11px] font-medium text-[#F2F2F3] ring-1 ring-[#2C2C31]"
            >
              <span>{label}</span>
              {shortcut && (
                <span className="shrink-0 whitespace-nowrap tabular-nums text-[10px] text-[#8E8E93]">
                  {shortcut}
                </span>
              )}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </div>
  );
}
