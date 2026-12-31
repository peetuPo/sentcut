import { forwardRef, type ReactNode } from 'react';
import { motion, type HTMLMotionProps } from 'framer-motion';
import { UI_EASE } from '../../config/app.ts';
import { Tooltip, type TooltipSide } from './Tooltip.tsx';

export interface IconButtonProps extends Omit<HTMLMotionProps<'button'>, 'children'> {
  label: string;
  shortcut?: string;
  tooltipSide?: TooltipSide;
  active?: boolean;
  destructive?: boolean;
  children: ReactNode;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  (
    {
      label,
      shortcut,
      tooltipSide = 'bottom',
      active = false,
      destructive = false,
      className = '',
      type = 'button',
      ...props
    },
    ref
  ) => {
    const colorClass = destructive
      ? 'text-[#8E8E93] hover:bg-[rgba(200,75,75,0.14)] hover:text-[#E06C6C]'
      : active
      ? 'bg-[#252529] text-[#F2F2F3]'
      : 'text-[#8E8E93] hover:bg-[#252529] hover:text-[#F2F2F3]';

    return (
      <Tooltip label={label} shortcut={shortcut} side={tooltipSide}>
        <motion.button
          ref={ref}
          type={type}
          aria-label={label}
          aria-pressed={active || undefined}
          whileTap={props.disabled ? undefined : { scale: 0.97 }}
          transition={{ duration: 0.12, ease: UI_EASE }}
          className={`inline-flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-[6px] transition-colors duration-[120ms] disabled:cursor-not-allowed disabled:text-[#55555A] disabled:hover:bg-transparent ${colorClass} ${className}`}
          {...props}
        />
      </Tooltip>
    );
  }
);

IconButton.displayName = 'IconButton';
