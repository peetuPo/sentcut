import { useRef, useState } from 'react';

interface ResizeHandleProps {
  orientation: 'vertical' | 'horizontal';
  ariaLabel: string;
  onResize: (delta: number) => void;
  onResizeEnd?: () => void;
}

/**
 * Zero-latency pointer-capture splitter bar.
 * Renders as a 1px divider tone gap with a wider invisible hit target.
 */
export function ResizeHandle({
  orientation,
  ariaLabel,
  onResize,
  onResizeEnd,
}: ResizeHandleProps) {
  const lastPosRef = useRef<number | null>(null);
  const [dragging, setDragging] = useState(false);

  const isVertical = orientation === 'vertical';

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    lastPosRef.current = isVertical ? event.clientX : event.clientY;
    setDragging(true);
    document.body.style.cursor = isVertical ? 'col-resize' : 'row-resize';
    document.body.style.userSelect = 'none';
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (lastPosRef.current === null) return;
    const current = isVertical ? event.clientX : event.clientY;
    const delta = current - lastPosRef.current;
    if (delta !== 0) {
      lastPosRef.current = current;
      onResize(delta);
    }
  };

  const finishDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (lastPosRef.current === null) return;
    lastPosRef.current = null;
    setDragging(false);
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    onResizeEnd?.();
  };

  return (
    <div
      role="separator"
      aria-orientation={isVertical ? 'vertical' : 'horizontal'}
      aria-label={ariaLabel}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      className={`group relative shrink-0 select-none bg-[#0B0B0C] ${
        isVertical
          ? 'w-[1px] cursor-col-resize'
          : 'h-[1px] cursor-row-resize'
      }`}
    >
      <div
        className={`absolute z-20 transition-colors duration-[120ms] ${
          isVertical
            ? 'inset-y-0 -left-[3px] w-[7px]'
            : 'inset-x-0 -top-[3px] h-[7px]'
        } ${
          dragging
            ? 'bg-white/30'
            : 'bg-transparent group-hover:bg-white/15'
        }`}
      />
    </div>
  );
}
