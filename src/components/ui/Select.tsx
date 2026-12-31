import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { CaretDown, Check } from '@phosphor-icons/react';
import { UI_EASE } from '../../config/app.ts';

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  description?: string;
  disabled?: boolean;
}

interface SelectProps<T extends string = string> {
  value: T;
  options: readonly SelectOption<T>[];
  onChange: (value: T) => void;
  ariaLabel?: string;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  triggerClassName?: string;
  menuMinWidth?: number;
  align?: 'left' | 'right';
}

interface MenuCoords {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
  openUp: boolean;
}

export function Select<T extends string = string>({
  value,
  options,
  onChange,
  ariaLabel,
  placeholder = 'Select…',
  disabled = false,
  className = '',
  triggerClassName = '',
  menuMinWidth = 140,
  align = 'left',
}: SelectProps<T>) {
  const listboxId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<MenuCoords | null>(null);
  const [activeIndex, setActiveIndex] = useState(-1);

  const selectedIndex = options.findIndex((o) => o.value === value);
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : null;

  const updatePosition = () => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const gap = 4;
    const pad = 8;
    const spaceBelow = window.innerHeight - rect.bottom - gap - pad;
    const spaceAbove = rect.top - gap - pad;
    const estimatedHeight = Math.min(260, options.length * 32 + 8);
    const openUp = spaceBelow < Math.min(estimatedHeight, 160) && spaceAbove > spaceBelow;
    const width = Math.max(rect.width, menuMinWidth);

    let left = align === 'right' ? rect.right - width : rect.left;
    if (left + width > window.innerWidth - pad) {
      left = Math.max(pad, window.innerWidth - pad - width);
    }
    if (left < pad) left = pad;

    const maxHeight = Math.max(96, Math.min(260, openUp ? spaceAbove : spaceBelow));

    setCoords({
      top: openUp ? undefined : rect.bottom + gap,
      bottom: openUp ? window.innerHeight - rect.top + gap : undefined,
      left,
      width,
      maxHeight,
      openUp,
    });
  };

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);
  }, [open, options.length, selectedIndex]);

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };

    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    const onScroll = (e: Event) => {
      // Allow scrolling inside the dropdown menu itself
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      setOpen(false);
    };

    const onResize = () => updatePosition();

    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open]);

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    itemRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex]);

  const handleSelect = (opt: SelectOption<T>) => {
    if (opt.disabled) return;
    onChange(opt.value);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const findNextEnabled = (start: number, step: 1 | -1): number => {
    const len = options.length;
    if (len === 0) return -1;
    let idx = start;
    for (let i = 0; i < len; i++) {
      idx = (idx + step + len) % len;
      if (!options[idx]?.disabled) return idx;
    }
    return -1;
  };

  const handleTriggerKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => findNextEnabled(prev, 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => findNextEnabled(prev, -1));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActiveIndex(findNextEnabled(-1, 1));
    } else if (e.key === 'End') {
      e.preventDefault();
      setActiveIndex(findNextEnabled(options.length, -1));
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const opt = options[activeIndex];
      if (opt) handleSelect(opt);
    } else if (e.key === 'Tab') {
      setOpen(false);
    }
  };

  return (
    <div className={`relative ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => {
          if (!disabled) setOpen((v) => !v);
        }}
        onKeyDown={handleTriggerKeyDown}
        className={`flex h-[28px] w-full items-center justify-between gap-2 rounded-[6px] bg-[#1C1C1F] px-2.5 text-left text-[12px] text-[#F2F2F3] ring-1 transition-colors duration-[120ms] focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 ${
          open
            ? 'bg-[#222226] ring-[#3A3A41]'
            : 'ring-transparent hover:bg-[#232327] focus-visible:ring-[#3A3A41]'
        } ${triggerClassName}`}
      >
        <span className="min-w-0 flex-1 truncate">
          {selectedOption ? (
            selectedOption.label
          ) : (
            <span className="text-[#55555A]">{placeholder}</span>
          )}
        </span>
        <CaretDown
          size={11}
          className={`shrink-0 text-[#8E8E93] transition-transform duration-150 ${
            open ? 'rotate-180 text-[#F2F2F3]' : ''
          }`}
        />
      </button>

      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {open && coords && (
              <motion.div
                ref={menuRef}
                id={listboxId}
                role="listbox"
                aria-label={ariaLabel}
                initial={{
                  opacity: 0,
                  y: coords.openUp ? 4 : -4,
                  scale: 0.98,
                }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{
                  opacity: 0,
                  y: coords.openUp ? 3 : -3,
                  scale: 0.98,
                }}
                transition={{ duration: 0.14, ease: UI_EASE }}
                style={{
                  position: 'fixed',
                  top: coords.top,
                  bottom: coords.bottom,
                  left: coords.left,
                  width: coords.width,
                  maxHeight: coords.maxHeight,
                  transformOrigin: coords.openUp ? 'bottom center' : 'top center',
                }}
                className="z-[120] overflow-y-auto rounded-[8px] bg-[#1C1C1F] p-1 shadow-[0_12px_32px_rgba(0,0,0,0.65)] ring-1 ring-[#2E2E33]"
              >
                {options.map((opt, idx) => {
                  const isSelected = opt.value === value;
                  const isHighlighted = idx === activeIndex;
                  return (
                    <button
                      key={opt.value}
                      ref={(el) => {
                        itemRefs.current[idx] = el;
                      }}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      disabled={opt.disabled}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => handleSelect(opt)}
                      className={`flex w-full items-center justify-between gap-2 rounded-[5px] px-2 py-1.5 text-left transition-colors duration-[100ms] disabled:cursor-not-allowed disabled:opacity-40 ${
                        isSelected
                          ? 'bg-[#2A2A2F] text-[#F2F2F3]'
                          : isHighlighted
                          ? 'bg-[#252529] text-[#F2F2F3]'
                          : 'text-[#C7C7CC] hover:bg-[#252529] hover:text-[#F2F2F3]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[11.5px] font-medium leading-tight">
                          {opt.label}
                        </div>
                        {opt.description && (
                          <div className="mt-0.5 truncate text-[10px] leading-tight text-[#8E8E93]">
                            {opt.description}
                          </div>
                        )}
                      </div>
                      {isSelected && <Check size={12} className="shrink-0 text-[#F2F2F3]" />}
                    </button>
                  );
                })}
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </div>
  );
}
