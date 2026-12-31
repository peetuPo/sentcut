import { AnimatePresence, motion } from 'framer-motion';
import { X } from '@phosphor-icons/react';
import { UI_EASE } from '../../config/app.ts';
import { useToastStore } from '../../store/toastStore.ts';

export function ToastContainer() {
  const toasts = useToastStore((s) => s.toasts);
  const dismiss = useToastStore((s) => s.dismiss);

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed bottom-4 right-4 z-[95] flex flex-col items-end gap-2"
    >
      <AnimatePresence initial={false}>
        {toasts.map((toast) => (
          <motion.div
            key={toast.id}
            layout
            initial={{ opacity: 0, y: 10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.98 }}
            transition={{ duration: 0.2, ease: UI_EASE }}
            className={`pointer-events-auto flex min-h-[36px] max-w-[400px] items-center gap-3 rounded-[9px] px-3 py-2.5 text-[12px] ring-1 ${
              toast.tone === 'error'
                ? 'bg-[#1F1516] text-[#F2D5D5] ring-[#5A2A2A]'
                : 'bg-[#1C1C1F] text-[#F2F2F3] ring-[#2C2C31]'
            }`}
          >
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <span className="leading-snug">{toast.message}</span>
              {toast.progress !== undefined && (
                <div
                  role="progressbar"
                  aria-label="Export progress"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(toast.progress)}
                  className="h-[4px] overflow-hidden rounded-full bg-[#303035]"
                >
                  <div
                    className="h-full rounded-full bg-white transition-[width] duration-200"
                    style={{ width: `${Math.max(0, Math.min(100, toast.progress))}%` }}
                  />
                </div>
              )}
            </div>
            {toast.action && (
              <button
                type="button"
                onClick={() => {
                  toast.action?.onClick();
                  dismiss(toast.id);
                }}
                className="shrink-0 whitespace-nowrap rounded-[4px] bg-[#2C2C31] px-2 py-1 text-[11px] font-medium text-[#FFFFFF] transition-colors duration-[120ms] hover:bg-[#3A3A41]"
              >
                {toast.action.label}
              </button>
            )}
            {toast.dismissible && (
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() => dismiss(toast.id)}
                className="shrink-0 text-[#8E8E93] transition-colors duration-[120ms] hover:text-[#F2F2F3]"
              >
                <X size={13} />
              </button>
            )}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
