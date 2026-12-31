import { create } from 'zustand';

export type ToastTone = 'default' | 'error';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastItem {
  id: string;
  message: string;
  tone: ToastTone;
  action?: ToastAction;
  progress?: number;
  dismissible: boolean;
  persistent: boolean;
}

interface ToastState {
  toasts: ToastItem[];
  show: (
    message: string,
    options?: {
      tone?: ToastTone;
      action?: ToastAction;
      durationMs?: number;
      progress?: number;
      dismissible?: boolean;
    }
  ) => string;
  update: (id: string, patch: Partial<Omit<ToastItem, 'id'>>) => void;
  dismiss: (id: string) => void;
}

const timers = new Map<string, number>();

export const useToastStore = create<ToastState>((set) => ({
  toasts: [],
  show: (message, options) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const durationMs = options?.durationMs ?? (options?.action ? 6000 : 3200);
    const toast: ToastItem = {
      id,
      message,
      tone: options?.tone ?? 'default',
      action: options?.action,
      progress: options?.progress,
      dismissible: options?.dismissible ?? true,
      persistent: durationMs === 0,
    };

    set((state) => {
      const next = [...state.toasts, toast];
      const persistent = next.filter((item) => item.persistent);
      const transient = next.filter((item) => !item.persistent).slice(-3);
      return { toasts: [...persistent, ...transient] };
    });

    if (durationMs > 0) {
      const timer = window.setTimeout(() => {
        timers.delete(id);
        set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }));
      }, durationMs);
      timers.set(id, timer);
    }

    return id;
  },
  update: (id, patch) =>
    set((state) => ({
      toasts: state.toasts.map((toast) => (toast.id === id ? { ...toast, ...patch } : toast)),
    })),
  dismiss: (id) => {
    const timer = timers.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timers.delete(id);
    }
    set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }));
  },
}));
