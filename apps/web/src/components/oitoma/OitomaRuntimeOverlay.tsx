import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';

import { useReducedMotion } from '../../hooks/useReducedMotion';
import { formatCountdown } from '../../lib/oitomaData';
import { useAppStore } from '../../stores/appStore';
import { useOitomaStore } from '../../stores/oitomaStore';
import { MoonPhaseIcon } from '../curtain/MoonPhaseIcon';

const SILK_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

function playSubtleChime(): void {
  if (typeof window === 'undefined') {
    return;
  }
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    return;
  }
  try {
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = [523.25, 659.25];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.22);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.22);
      gain.gain.exponentialRampToValueAtTime(0.06, now + idx * 0.22 + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.22 + 0.65);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.22);
      osc.stop(now + idx * 0.22 + 0.7);
    });
    window.setTimeout(() => {
      void ctx.close();
    }, 1500);
  } catch {
    // Audio playback may be blocked by browser autoplay policies; fail silently.
  }
}

export function OitomaRuntimeOverlay() {
  const reducedMotion = useReducedMotion();
  const activeTab = useAppStore((state) => state.activeTab);
  const setActiveTab = useAppStore((state) => state.setActiveTab);

  const status = useOitomaStore((state) => state.status);
  const mode = useOitomaStore((state) => state.mode);
  const label = useOitomaStore((state) => state.label);
  const targetAtMs = useOitomaStore((state) => state.targetAtMs);
  const soundEnabled = useOitomaStore((state) => state.soundEnabled);
  const triggerTimer = useOitomaStore((state) => state.triggerTimer);
  const snoozeTimer = useOitomaStore((state) => state.snoozeTimer);
  const dismissTriggered = useOitomaStore((state) => state.dismissTriggered);

  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const chimedRef = useRef(false);

  useEffect(() => {
    if (status !== 'armed' || targetAtMs === null) {
      return undefined;
    }

    const checkTrigger = () => {
      const current = Date.now();
      setNowMs(current);
      if (current >= targetAtMs) {
        triggerTimer();
      }
    };

    const interval = window.setInterval(checkTrigger, 500);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkTrigger();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [status, targetAtMs, triggerTimer]);

  useEffect(() => {
    if (status === 'triggered') {
      if (!chimedRef.current && soundEnabled) {
        chimedRef.current = true;
        playSubtleChime();
      }
    } else {
      chimedRef.current = false;
    }
  }, [status, soundEnabled]);

  useEffect(() => {
    if (status !== 'triggered') {
      return undefined;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        dismissTriggered();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [status, dismissTriggered]);

  return (
    <>
      {/* Subtle compact pill when armed while viewing another tab */}
      {status === 'armed' && targetAtMs !== null && activeTab !== 'curtain' && (
        <div className="fixed right-4 bottom-[calc(5.25rem+env(safe-area-inset-bottom))] z-30">
          <button
            type="button"
            onClick={() => setActiveTab('curtain')}
            className="cursor-pointer rounded-full border border-tobari-border-strong bg-tobari-surface/95 px-3.5 py-1.5 text-[11px] font-medium text-tobari-text-primary shadow-lg backdrop-blur-md transition-colors hover:border-tobari-accent-plus"
          >
            お暇タイマー {formatCountdown(targetAtMs - nowMs)}
          </button>
        </div>
      )}

      {/* Triggered serene reminder / original simulation overlay */}
      <AnimatePresence>
        {status === 'triggered' && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="oitoma-triggered-title"
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reducedMotion ? 0.01 : 0.3, ease: SILK_EASE }}
              className="absolute inset-0 bg-tobari-overlay backdrop-blur-[18px]"
            />

            {mode === 'call_simulation' ? (
              /* Original Tobari serene simulation screen (strictly NOT mimicking iOS Phone / CallKit) */
              <motion.div
                initial={{ opacity: 0, y: reducedMotion ? 0 : 14 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: reducedMotion ? 0 : 12 }}
                transition={{ duration: reducedMotion ? 0.01 : 0.4, ease: SILK_EASE }}
                className="relative z-10 flex w-full max-w-sm flex-col items-center rounded-3xl border border-tobari-border-strong bg-tobari-surface/95 px-7 py-9 text-center text-tobari-text-primary shadow-2xl"
              >
                <p className="text-[11px] tracking-[0.2em] text-tobari-accent-plus">
                  TOBARI · お暇リマインダー
                </p>

                <div
                  className={`mt-6 flex h-20 w-20 items-center justify-center rounded-full border border-tobari-accent-plus/60 bg-tobari-surface-subtle text-tobari-accent-plus ${
                    reducedMotion ? '' : 'animate-pulse'
                  }`}
                >
                  <MoonPhaseIcon level={2} className="h-9 w-9" />
                </div>

                <h2
                  id="oitoma-triggered-title"
                  className="mt-6 font-serif text-2xl font-medium tracking-[0.06em]"
                >
                  {label}
                </h2>
                <p className="mt-2.5 text-xs leading-relaxed text-tobari-text-secondary">
                  退席のきっかけ用セルフ・リマインダー（シミュレーション画面）です。実通話ではありません。
                </p>

                <div className="mt-8 flex w-full flex-col gap-2.5">
                  <button
                    type="button"
                    onClick={dismissTriggered}
                    className="w-full cursor-pointer rounded-full bg-tobari-btn-primary-bg px-5 py-3 text-xs font-medium text-tobari-btn-primary-text transition-opacity hover:opacity-90"
                  >
                    確認して退席する（終了）
                  </button>
                  <button
                    type="button"
                    onClick={() => snoozeTimer(5)}
                    className="w-full cursor-pointer rounded-full border border-tobari-border-strong bg-tobari-surface-subtle px-5 py-2.5 text-xs text-tobari-text-secondary transition-colors hover:text-tobari-text-primary"
                  >
                    あと5分延ばす
                  </button>
                </div>
              </motion.div>
            ) : (
              /* Free quiet reminder card */
              <motion.div
                initial={{ opacity: 0, y: reducedMotion ? 0 : 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: reducedMotion ? 0 : 10 }}
                transition={{ duration: reducedMotion ? 0.01 : 0.32, ease: SILK_EASE }}
                className="relative z-10 w-full max-w-sm rounded-3xl border border-tobari-border-strong bg-tobari-surface p-6 text-center text-tobari-text-primary shadow-2xl"
              >
                <p className="text-[11px] tracking-[0.18em] text-tobari-urgency-low">
                  QUIET REMINDER · お暇の合図
                </p>
                <h2
                  id="oitoma-triggered-title"
                  className="mt-2 font-serif text-xl font-medium tracking-[0.05em]"
                >
                  お暇の時刻になりました
                </h2>
                <p className="mt-2.5 rounded-2xl border border-tobari-border bg-tobari-surface-subtle px-4 py-3 font-serif text-sm text-tobari-text-primary">
                  「{label}」
                </p>
                <p className="mt-2.5 text-xs leading-relaxed text-tobari-text-secondary">
                  ひと息ついて、ご自身のペースで場を離れて大丈夫です。
                </p>

                <div className="mt-6 flex flex-wrap justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => snoozeTimer(5)}
                    className="cursor-pointer rounded-full border border-tobari-border px-4 py-2 text-xs text-tobari-text-secondary transition-colors hover:text-tobari-text-primary"
                  >
                    あと5分延ばす
                  </button>
                  <button
                    type="button"
                    onClick={dismissTriggered}
                    className="cursor-pointer rounded-full bg-tobari-btn-primary-bg px-5 py-2 text-xs font-medium text-tobari-btn-primary-text transition-opacity hover:opacity-90"
                  >
                    確認して閉じる
                  </button>
                </div>
              </motion.div>
            )}
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
