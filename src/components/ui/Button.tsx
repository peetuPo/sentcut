import { forwardRef } from 'react';
import { motion, type HTMLMotionProps } from 'framer-motion';
import { UI_EASE } from '../../config/app.ts';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'destructive';

export interface ButtonProps extends Omit<HTMLMotionProps<'button'>, 'children'> {
  variant?: ButtonVariant;
  fullWidth?: boolean;
  children: React.ReactNode;
}

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    'bg-[#FFFFFF] text-[#0B0B0C] hover:bg-[#E5E5E7] disabled:bg-[#2C2C31] disabled:text-[#55555A]',
  secondary:
    'bg-[#1C1C1F] text-[#F2F2F3] hover:bg-[#252529] disabled:bg-[#1C1C1F] disabled:text-[#55555A]',
  ghost:
    'bg-transparent text-[#8E8E93] hover:bg-[#252529] hover:text-[#F2F2F3] disabled:text-[#55555A] disabled:hover:bg-transparent',
  destructive:
    'bg-[rgba(200,75,75,0.14)] text-[#E06C6C] hover:bg-[rgba(200,75,75,0.24)] disabled:text-[#55555A] disabled:bg-transparent',
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant = 'secondary', fullWidth = false, className = '', type = 'button', ...props }, ref) => {
    return (
      <motion.button
        ref={ref}
        type={type}
        whileTap={props.disabled ? undefined : { scale: 0.97 }}
        transition={{ duration: 0.12, ease: UI_EASE }}
        className={`inline-flex h-[28px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[6px] px-3 text-[12px] font-medium transition-colors duration-[120ms] disabled:cursor-not-allowed ${
          fullWidth ? 'w-full' : ''
        } ${variantClasses[variant]} ${className}`}
        {...props}
      />
    );
  }
);

Button.displayName = 'Button';
