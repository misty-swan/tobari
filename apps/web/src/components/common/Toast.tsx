import { useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';

import { useAppStore } from '../../stores/appStore';

const SILK_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export function Toast() {
  const toast = useAppStore((state) => state.toast);
  const dismissToast = useAppStore((state) => state.dismissToast);

  useEffect(() => {
    if (!toast) {
      return undefined;
    }
    const timer = window.setTimeout(() => {
      dismissToast();
    }, 3600);
    return () => {
      window.clearTimeout(timer);
    };
  }, [toast, dismissToast]);

  return (
    <div
      aria-live="polite"
      aria-atomic="true"
      className="pointer-events-none fixed inset-x-0 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-50 flex justify-center px-4"
    >
      <AnimatePresence mode="wait">
        {toast && (
          <motion.div
            key={toast.id}
            role="status"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
            transition={{ duration: 0.28, ease: SILK_EASE }}
            className="pointer-events-auto flex max-w-md items-center gap-3 rounded-full border border-tobari-border-strong bg-tobari-surface px-4 py-2.5 text-xs text-tobari-text-primary shadow-lg"
          >
            <span className="leading-relaxed">{toast.message}</span>
            <button
              type="button"
              onClick={dismissToast}
              aria-label="通知を閉じる"
              className="shrink-0 cursor-pointer text-tobari-text-secondary transition-colors hover:text-tobari-text-primary"
            >
              ×
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
