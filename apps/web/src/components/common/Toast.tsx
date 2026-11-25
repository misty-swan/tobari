import { useEffect } from 'react';

import { useAppStore } from '../../stores/appStore';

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
      {toast && (
        <div
          key={toast.id}
          role="status"
          className="tobari-toast-in pointer-events-auto flex max-w-md items-center gap-3 rounded-full border border-tobari-border-strong bg-tobari-surface px-4 py-2.5 text-xs text-tobari-text-primary shadow-lg"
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
        </div>
      )}
    </div>
  );
}
