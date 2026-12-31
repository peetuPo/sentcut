import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { X } from '@phosphor-icons/react';
import { UI_EASE } from '../../config/app.ts';
import { IconButton } from './IconButton.tsx';

interface DialogProps {
  open: boolean;
  title: string;
  onClose: () => void;
  widthClass?: string;
  closeOnEscape?: boolean;
  closeOnBackdrop?: boolean;
  children: ReactNode;
}

export function Dialog({
  open,
  title,
  onClose,
  widthClass = 'max-w-[420px]',
  closeOnEscape = true,
  closeOnBackdrop = true,
  children,
}: DialogProps) {
  useEffect(() => {
    if (!open || !closeOnEscape) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, closeOnEscape]);

  return createPortal(
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={title}
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2, ease: UI_EASE }}
            className="absolute inset-0 bg-black/70"
            onPointerDown={(e) => {
              if (closeOnBackdrop && e.target === e.currentTarget) onClose();
            }}
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98, y: 4 }}
            transition={{ duration: 0.28, ease: UI_EASE }}
            onPointerDown={(e) => e.stopPropagation()}
            className={`relative w-full ${widthClass} rounded-[10px] bg-[#141416] shadow-[0_24px_64px_rgba(0,0,0,0.72)] ring-1 ring-[#2A2A2F]`}
          >
            <div className="flex h-[44px] items-center justify-between border-b border-[#232327] px-4">
              <h2 className="text-[13px] font-medium text-[#F2F2F3]">{title}</h2>
              <IconButton
                label="Close"
                shortcut={closeOnEscape ? 'Esc' : undefined}
                onClick={onClose}
              >
                <X size={14} />
              </IconButton>
            </div>
            <div className="p-4">{children}</div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}
