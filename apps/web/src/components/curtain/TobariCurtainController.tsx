import { useCallback, useEffect, useRef, useState } from 'react';

import { useReducedMotion } from '../../hooks/useReducedMotion';
import { startAmbientSound, stopAmbientSound } from '../../lib/ambientAudio';
import {
  AMBIENT_SOUND_OPTIONS,
  formatExpectedReturnLabel,
  getBatteryOption,
  getPresetMessageText,
  resolveEffectiveAmbientSound,
  resolveEffectiveCurtainTexture,
  REST_DURATION_OPTIONS,
  shouldCommitCurtainToggle,
} from '../../lib/curtainData';
import { useAppStore } from '../../stores/appStore';
import { useAuthStore } from '../../stores/authStore';
import { useCurtainStore } from '../../stores/curtainStore';
import { MoonPhaseIcon } from './MoonPhaseIcon';
import { WashiTexture } from './WashiTexture';

interface DragSession {
  active: boolean;
  mode: 'lower' | 'raise';
  pointerId: number;
  startY: number;
  lastY: number;
  lastTime: number;
  velocity: number;
  progress: number;
  rafId: number | null;
}

/**
 * Global top-handle 60fps Pointer Events curtain controller shared across all 3 tabs.
 * Works entirely locally (offline / guest safe).
 */
export function TobariCurtainController() {
  const reducedMotion = useReducedMotion();
  const curtainState = useCurtainStore((state) => state.curtainState);
  const restDuration = useCurtainStore((state) => state.restDuration);
  const restUntilIso = useCurtainStore((state) => state.restUntilIso);
  const batteryLevel = useCurtainStore((state) => state.batteryLevel);
  const presetMessageCode = useCurtainStore((state) => state.presetMessageCode);
  const curtainTexture = useCurtainStore((state) => state.curtainTexture);
  const ambientSound = useCurtainStore((state) => state.ambientSound);
  const ambientPlaying = useCurtainStore((state) => state.ambientPlaying);
  const sanctuaryExpanded = useCurtainStore((state) => state.sanctuaryExpanded);

  const lowerCurtain = useCurtainStore((state) => state.lowerCurtain);
  const raiseCurtain = useCurtainStore((state) => state.raiseCurtain);
  const setRestDuration = useCurtainStore((state) => state.setRestDuration);
  const setAmbientPlaying = useCurtainStore((state) => state.setAmbientPlaying);
  const setSanctuaryExpanded = useCurtainStore((state) => state.setSanctuaryExpanded);

  const setActiveTab = useAppStore((state) => state.setActiveTab);
  const isPlus = useAuthStore((state) => state.user?.plan_tier === 'plus');
  const effectiveTexture = resolveEffectiveCurtainTexture(curtainTexture, isPlus);
  const effectiveSound = resolveEffectiveAmbientSound(ambientSound, isPlus);

  const [isDragging, setIsDragging] = useState(false);

  const panelRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragSession>({
    active: false,
    mode: 'lower',
    pointerId: -1,
    startY: 0,
    lastY: 0,
    lastTime: 0,
    velocity: 0,
    progress: 0,
    rafId: null,
  });

  const isOverlayOpen = curtainState === 'lowered' && sanctuaryExpanded;

  const applyPanelProgress = useCallback((progress: number) => {
    const panel = panelRef.current;
    if (!panel) {
      return;
    }
    const clamped = Math.max(0, Math.min(1, progress));
    const offsetPct = (-1 + clamped) * 100;
    panel.style.transform = `translate3d(0, ${offsetPct.toFixed(2)}%, 0)`;
    panel.style.opacity = clamped > 0.01 ? '1' : '0';
  }, []);

  useEffect(() => {
    const drag = dragRef.current;
    return () => {
      if (drag.rafId !== null) {
        window.cancelAnimationFrame(drag.rafId);
      }
    };
  }, []);

  useEffect(() => {
    if (dragRef.current.active) {
      return;
    }
    applyPanelProgress(isOverlayOpen ? 1 : 0);
  }, [isOverlayOpen, applyPanelProgress]);

  useEffect(() => {
    if (!isOverlayOpen) {
      return undefined;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSanctuaryExpanded(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOverlayOpen, setSanctuaryExpanded]);

  const startDrag = (
    mode: 'lower' | 'raise',
    event: React.PointerEvent<HTMLElement>,
  ) => {
    if (event.button > 0) {
      return;
    }
    const target = event.currentTarget;
    if (typeof target.setPointerCapture === 'function') {
      try {
        target.setPointerCapture(event.pointerId);
      } catch {
        // Ignore synthetic capture failures.
      }
    }

    const now = performance.now();
    dragRef.current = {
      active: true,
      mode,
      pointerId: event.pointerId,
      startY: event.clientY,
      lastY: event.clientY,
      lastTime: now,
      velocity: 0,
      progress: mode === 'lower' ? 0 : 1,
      rafId: dragRef.current.rafId,
    };
    setIsDragging(true);
  };

  const moveDrag = (event: React.PointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag.active || drag.pointerId !== event.pointerId) {
      return;
    }

    const travelDistance = Math.max(240, (window.innerHeight || 680) * 0.58);
    const deltaY = event.clientY - drag.startY;
    const rawProgress =
      drag.mode === 'lower'
        ? Math.max(0, deltaY) / travelDistance
        : 1 + Math.min(0, deltaY) / travelDistance;
    const clamped = Math.max(0, Math.min(1, rawProgress));

    const now = performance.now();
    const dt = Math.max(1, now - drag.lastTime);
    drag.velocity = (event.clientY - drag.lastY) / dt;
    drag.lastY = event.clientY;
    drag.lastTime = now;
    drag.progress = clamped;

    if (drag.rafId === null) {
      drag.rafId = window.requestAnimationFrame(() => {
        dragRef.current.rafId = null;
        applyPanelProgress(dragRef.current.progress);
      });
    }
  };

  const endDrag = (event: React.PointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag.active || drag.pointerId !== event.pointerId) {
      return;
    }
    drag.active = false;
    if (drag.rafId !== null) {
      window.cancelAnimationFrame(drag.rafId);
      drag.rafId = null;
    }

    const movedDistance = Math.abs(event.clientY - drag.startY);
    const isLowerGesture = drag.mode === 'lower';
    const committed =
      movedDistance > 8 &&
      shouldCommitCurtainToggle(drag.progress, drag.velocity, isLowerGesture);

    setIsDragging(false);

    if (isLowerGesture) {
      if (committed) {
        applyPanelProgress(1);
        lowerCurtain({ expandSanctuary: true });
      } else {
        applyPanelProgress(isOverlayOpen ? 1 : 0);
      }
    } else if (committed) {
      applyPanelProgress(0);
      raiseCurtain();
    } else {
      applyPanelProgress(1);
    }
  };

  useEffect(() => {
    if (isPlus && curtainState === 'lowered' && ambientPlaying && effectiveSound !== 'none') {
      startAmbientSound(effectiveSound);
    } else {
      stopAmbientSound();
    }
  }, [isPlus, curtainState, ambientPlaying, effectiveSound]);

  useEffect(() => {
    return () => {
      stopAmbientSound();
    };
  }, []);

  const batteryOption = getBatteryOption(batteryLevel);
  const returnLabel = formatExpectedReturnLabel(restUntilIso, restDuration);
  const presetText = getPresetMessageText(presetMessageCode);
  const soundLabel =
    AMBIENT_SOUND_OPTIONS.find((item) => item.id === effectiveSound)?.label ?? '無音';

  const handleToggleTopButton = () => {
    if (curtainState === 'lowered') {
      setSanctuaryExpanded(!sanctuaryExpanded);
    } else {
      lowerCurtain({ expandSanctuary: true });
    }
  };

  return (
    <>
      {/* Persistent Top Swipe Handle Strip */}
      <div className="sticky top-0 z-30 border-b border-tobari-border bg-tobari-bg/92 backdrop-blur-md pt-[env(safe-area-inset-top)]">
        <div
          onPointerDown={(e) => startDrag('lower', e)}
          onPointerMove={moveDrag}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          className="mx-auto flex h-11 max-w-xl items-center justify-between gap-3 px-4 touch-none select-none"
        >
          <div className="flex min-w-0 items-center gap-2 text-xs text-tobari-text-secondary">
            <span
              className={`inline-block h-2 w-2 shrink-0 rounded-full ${
                curtainState === 'lowered'
                  ? 'bg-tobari-accent-plus'
                  : 'bg-tobari-urgency-low/65'
              }`}
            />
            <span className="truncate">
              {curtainState === 'lowered'
                ? `帳が下りています · ${returnLabel.replace('戻る目安：', '')}`
                : '上から引いて帳を下ろす'}
            </span>
          </div>

          <div
            aria-hidden="true"
            className="hidden h-1 w-10 shrink-0 rounded-full bg-tobari-border-strong sm:block"
          />

          <div className="flex shrink-0 items-center gap-2">
            {curtainState === 'lowered' ? (
              <>
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={handleToggleTopButton}
                  aria-expanded={sanctuaryExpanded}
                  aria-label="静養幕の画面を開く"
                  className="cursor-pointer rounded-full border border-tobari-border bg-tobari-surface px-3 py-1 text-[11px] font-medium text-tobari-text-primary transition-colors hover:border-tobari-accent-plus"
                >
                  幕を見る
                </button>
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={raiseCurtain}
                  className="cursor-pointer rounded-full border border-tobari-border px-2.5 py-1 text-[11px] text-tobari-text-secondary transition-colors hover:text-tobari-text-primary"
                >
                  上げる
                </button>
              </>
            ) : (
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={handleToggleTopButton}
                aria-expanded={false}
                aria-label="帳を下ろす"
                className="cursor-pointer rounded-full border border-tobari-border bg-tobari-surface px-3 py-1 text-[11px] font-medium text-tobari-text-primary transition-colors hover:border-tobari-accent-plus"
              >
                帳を下ろす
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Full-viewport 60fps Translucent Sanctuary Curtain Overlay */}
      <div
        ref={panelRef}
        role={isOverlayOpen ? 'dialog' : undefined}
        aria-modal={isOverlayOpen ? 'true' : undefined}
        aria-hidden={!isOverlayOpen && !isDragging}
        aria-label="帳（静養モード）"
        style={{
          transform: isOverlayOpen ? 'translate3d(0, 0, 0)' : 'translate3d(0, -100%, 0)',
          opacity: isOverlayOpen ? 1 : 0,
          transition:
            isDragging || reducedMotion
              ? 'none'
              : 'transform var(--tobari-duration-curtain) var(--tobari-ease-silk), opacity var(--tobari-duration-standard) var(--tobari-ease-silk)',
        }}
        className={`fixed inset-0 z-40 flex flex-col justify-between bg-tobari-overlay backdrop-blur-[18px] text-tobari-text-primary ${
          isOverlayOpen || isDragging ? 'pointer-events-auto' : 'pointer-events-none'
        }`}
      >
        <WashiTexture className="text-tobari-text-primary" texture={effectiveTexture} />

        <div className="relative z-10 mx-auto flex w-full max-w-xl items-center justify-between px-6 pt-[max(1.5rem,env(safe-area-inset-top))]">
          <p className="text-xs tracking-[0.2em] text-tobari-text-secondary">
            TOBARI · 静養モード
          </p>
          <button
            type="button"
            onClick={() => setSanctuaryExpanded(false)}
            className="cursor-pointer rounded-full border border-tobari-border-strong bg-tobari-surface/75 px-3.5 py-1.5 text-xs text-tobari-text-primary transition-colors hover:border-tobari-accent-plus"
          >
            幕をたたむ
          </button>
        </div>

        <div className="relative z-10 mx-auto flex w-full max-w-md flex-col items-center px-6 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-full border border-tobari-border-strong bg-tobari-surface/70 text-tobari-accent-plus">
            <MoonPhaseIcon level={batteryLevel} className="h-7 w-7" />
          </div>

          <h2 className="mt-5 font-serif text-2xl font-medium tracking-[0.1em]">
            帳が下りています
          </h2>
          <p className="mt-2 font-serif text-base text-tobari-text-primary">
            「{presetText}」
          </p>
          <p className="mt-2 text-xs text-tobari-text-secondary">
            社会的バッテリー：{batteryOption.name}（{batteryOption.caption}） · {returnLabel}
          </p>

          <div className="mt-6 flex flex-wrap justify-center gap-2">
            {REST_DURATION_OPTIONS.map((option) => {
              const selected = restDuration === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => setRestDuration(option.id)}
                  className={`cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors ${
                    selected
                      ? 'border-tobari-accent-plus bg-tobari-chip-active-bg text-tobari-chip-active-text'
                      : 'border-tobari-border bg-tobari-surface/70 text-tobari-text-secondary hover:text-tobari-text-primary'
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>

          <div className="mt-7 flex w-full flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:justify-center">
            {isPlus && effectiveSound !== 'none' && (
              <button
                type="button"
                onClick={() => setAmbientPlaying(!ambientPlaying)}
                className="cursor-pointer rounded-full border border-tobari-accent-plus/70 bg-tobari-surface/80 px-5 py-2.5 text-xs font-medium text-tobari-accent-plus transition-colors hover:border-tobari-accent-plus"
              >
                {ambientPlaying ? `環境音（${soundLabel}）を止める` : `環境音（${soundLabel}）を鳴らす`}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setSanctuaryExpanded(false);
                setActiveTab('filter');
              }}
              className="cursor-pointer rounded-full bg-tobari-btn-primary-bg px-5 py-2.5 text-xs font-medium text-tobari-btn-primary-text transition-opacity hover:opacity-90"
            >
              帳を下ろしたまま濾過へ
            </button>
            <button
              type="button"
              onClick={raiseCurtain}
              className="cursor-pointer rounded-full border border-tobari-border-strong bg-tobari-surface/80 px-5 py-2.5 text-xs font-medium text-tobari-text-primary transition-colors hover:border-tobari-accent-plus"
            >
              帳を上げる
            </button>
          </div>
        </div>

        {/* Bottom Swipe-Up Handle to Raise the Curtain */}
        <div
          onPointerDown={(e) => startDrag('raise', e)}
          onPointerMove={moveDrag}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          className="relative z-10 flex flex-col items-center gap-2 px-6 pt-4 pb-[max(1.75rem,env(safe-area-inset-bottom))] touch-none select-none"
        >
          <p className="text-xs tracking-[0.12em] text-tobari-text-secondary">
            上へ引いて帳を上げる
          </p>
          <div className="h-1.5 w-14 rounded-full bg-tobari-border-strong" />
        </div>
      </div>
    </>
  );
}
