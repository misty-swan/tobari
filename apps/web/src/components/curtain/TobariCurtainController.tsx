import { useCallback, useEffect, useRef, useState } from 'react';

import { useReducedMotion } from '../../hooks/useReducedMotion';
import { startAmbientSound, stopAmbientSound } from '../../lib/ambientAudio';
import {
  AMBIENT_SOUND_OPTIONS,
  formatExpectedReturnLabel,
  getBatteryOption,
  getCurtainDragHint,
  getPresetMessageText,
  resolveEffectiveAmbientSound,
  resolveEffectiveCurtainTexture,
  REST_DURATION_OPTIONS,
  shouldCommitCurtainToggle,
} from '../../lib/curtainData';
import { useAppStore } from '../../stores/appStore';
import { useAuthStore } from '../../stores/authStore';
import { useCurtainStore } from '../../stores/curtainStore';
import { CurtainVeilSurface } from './CurtainVeilSurface';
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
 * Global top-valance 60fps Pointer Events curtain controller shared across all 3 tabs.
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
  const scrimRef = useRef<HTMLDivElement | null>(null);
  const topHintRef = useRef<HTMLSpanElement | null>(null);
  const bottomHintRef = useRef<HTMLSpanElement | null>(null);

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

  const applyPanelProgress = useCallback(
    (progress: number, dragHint?: { velocity: number; isLowering: boolean }) => {
      const clamped = Math.max(0, Math.min(1, progress));
      const panel = panelRef.current;
      if (panel) {
        const offsetPct = (-1 + clamped) * 100;
        panel.style.transform = `translate3d(0, ${offsetPct.toFixed(2)}%, 0)`;
        panel.style.opacity = clamped > 0.01 ? '1' : '0';
      }

      const scrim = scrimRef.current;
      if (scrim) {
        scrim.style.opacity = (clamped * 0.45).toFixed(3);
      }

      if (dragHint) {
        const hintText = getCurtainDragHint(clamped, dragHint.velocity, dragHint.isLowering);
        if (dragHint.isLowering && topHintRef.current) {
          topHintRef.current.textContent = hintText;
        }
        if (!dragHint.isLowering && bottomHintRef.current) {
          bottomHintRef.current.textContent = hintText;
        }
      }
    },
    [],
  );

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
        applyPanelProgress(dragRef.current.progress, {
          velocity: dragRef.current.velocity,
          isLowering: dragRef.current.mode === 'lower',
        });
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

  const idleTopLabel =
    curtainState === 'lowered'
      ? `帳を下ろして静養中 · ${returnLabel.replace('戻る目安：', '')}`
      : '下へ引いて「帳」を下ろす';

  return (
    <>
      {/* Persistent Top Valance & Pull-Cord Strip */}
      <header
        aria-label="帳の操作バー"
        className="tobari-curtain-valance sticky top-0 z-30 overflow-hidden border-b border-[var(--tobari-curtain-trim)] bg-[var(--tobari-curtain-hem-bg)]/94 pt-[env(safe-area-inset-top)] backdrop-blur-md"
      >
        <WashiTexture className="text-tobari-text-primary opacity-70" texture={effectiveTexture} />

        <div
          onPointerDown={(e) => startDrag('lower', e)}
          onPointerMove={moveDrag}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          className="relative z-10 mx-auto flex max-w-xl flex-col px-4 pt-2 pb-1.5 touch-none select-none"
        >
          <div className="flex items-center justify-between gap-2.5">
            <div className="flex min-w-0 items-center gap-2 text-xs text-tobari-text-secondary">
              <span
                className={`inline-block h-2 w-2 shrink-0 rounded-full ${
                  curtainState === 'lowered'
                    ? 'bg-tobari-accent-plus'
                    : 'bg-tobari-urgency-low/80'
                }`}
              />
              <span
                ref={topHintRef}
                className={`truncate ${
                  isDragging ? 'font-medium text-tobari-accent-plus' : ''
                }`}
              >
                {idleTopLabel}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {curtainState === 'lowered' ? (
                <>
                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={handleToggleTopButton}
                    aria-expanded={sanctuaryExpanded}
                    aria-label="静養幕の画面を開く"
                    className="cursor-pointer rounded-full border border-tobari-border-strong bg-tobari-surface px-3 py-1 text-[11px] font-medium text-tobari-text-primary transition-colors hover:border-tobari-accent-plus"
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
                  className="cursor-pointer rounded-full border border-tobari-border-strong bg-tobari-surface px-3 py-1 text-[11px] font-medium text-tobari-text-primary transition-colors hover:border-tobari-accent-plus"
                >
                  帳を下ろす
                </button>
              )}
            </div>
          </div>

          {/* Centered Tactile Pull-Tab visible on both mobile and desktop */}
          <div
            aria-hidden="true"
            className="mt-1 flex items-center justify-center gap-1.5"
          >
            <span className="h-1 w-10 rounded-full bg-tobari-border-strong" />
            {curtainState === 'open' && !isDragging && (
              <svg
                viewBox="0 0 12 8"
                fill="none"
                className="tobari-pull-cue h-2 w-3 text-tobari-accent-plus"
              >
                <path
                  d="M1.5 1.5L6 6l4.5-4.5"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            )}
          </div>
        </div>
      </header>

      {/* Live Backdrop Dim Scrim during drag / lowered state */}
      <div
        ref={scrimRef}
        aria-hidden="true"
        style={{
          opacity: isOverlayOpen ? 0.45 : 0,
          transition:
            isDragging || reducedMotion
              ? 'none'
              : 'opacity var(--tobari-duration-standard) var(--tobari-ease-silk)',
        }}
        className="pointer-events-none fixed inset-0 z-35 bg-black"
      />

      {/* Full-viewport 60fps Translucent Sanctuary Curtain Overlay */}
      <div
        ref={panelRef}
        role={isOverlayOpen ? 'dialog' : undefined}
        aria-modal={isOverlayOpen ? 'true' : undefined}
        aria-hidden={!isOverlayOpen && !isDragging}
        inert={!isOverlayOpen && !isDragging ? true : undefined}
        aria-label="帳（静養モード）"
        style={{
          transform: isOverlayOpen ? 'translate3d(0, 0, 0)' : 'translate3d(0, -100%, 0)',
          opacity: isOverlayOpen ? 1 : 0,
          transition:
            isDragging || reducedMotion
              ? 'none'
              : 'transform var(--tobari-duration-curtain) var(--tobari-ease-curtain), opacity var(--tobari-duration-standard) var(--tobari-ease-silk)',
        }}
        className={`fixed inset-0 z-40 flex flex-col ${
          isOverlayOpen || isDragging ? 'pointer-events-auto' : 'pointer-events-none'
        }`}
      >
        <CurtainVeilSurface
          texture={effectiveTexture}
          className="flex-1"
          hemSlot={
            <div
              onPointerDown={(e) => startDrag('raise', e)}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              className="flex flex-col items-center gap-1.5 px-6 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] touch-none select-none"
            >
              <svg
                viewBox="0 0 16 10"
                fill="none"
                aria-hidden="true"
                className="h-2.5 w-4 text-tobari-accent-plus"
              >
                <path
                  d="M2 8l6-5.5L14 8"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <span
                ref={bottomHintRef}
                className="text-xs tracking-[0.12em] text-tobari-text-secondary"
              >
                上へ押し上げて帳を上げる
              </span>
              <div className="mt-0.5 h-1.5 w-14 rounded-full bg-tobari-border-strong" />
            </div>
          }
        >
          {/* Curtain Top Bar */}
          <div className="mx-auto flex w-full max-w-xl items-center justify-between px-6 pt-[max(1.25rem,env(safe-area-inset-top))]">
            <p className="text-xs tracking-[0.2em] text-tobari-text-secondary">
              TOBARI · 静養の間
            </p>
            <button
              type="button"
              onClick={() => setSanctuaryExpanded(false)}
              className="cursor-pointer rounded-full border border-tobari-border-strong bg-tobari-surface/80 px-3.5 py-1.5 text-xs text-tobari-text-primary transition-colors hover:border-tobari-accent-plus"
            >
              幕をたたむ（画面へ戻る）
            </button>
          </div>

          {/* Sanctuary Centerpiece */}
          <div className="mx-auto my-auto flex w-full max-w-md flex-col items-center px-6 py-4 text-center">
            <div className="relative flex h-16 w-16 items-center justify-center rounded-full border border-tobari-border-strong bg-tobari-surface/75 text-tobari-accent-plus shadow-sm">
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -inset-1.5 rounded-full border border-tobari-border"
              />
              <MoonPhaseIcon level={batteryLevel} className="h-8 w-8" />
            </div>

            <h2 className="mt-5 font-serif text-2xl font-medium tracking-[0.12em]">
              帳が下りています
            </h2>

            <div className="mt-3 w-full max-w-sm rounded-2xl border border-tobari-border bg-tobari-surface/65 px-5 py-3.5">
              <p className="font-serif text-base tracking-[0.04em] text-tobari-text-primary">
                「{presetText}」
              </p>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-xs">
              <span className="rounded-full border border-tobari-border bg-tobari-surface/70 px-3 py-1 text-tobari-text-secondary">
                月相：{batteryOption.name}（{batteryOption.caption}）
              </span>
              <span className="rounded-full border border-tobari-border bg-tobari-surface/70 px-3 py-1 text-tobari-text-secondary">
                {returnLabel}
              </span>
            </div>

            <div className="mt-6 w-full max-w-sm">
              <p className="text-[11px] tracking-[0.14em] text-tobari-text-secondary">
                静養時間の目安（いつでも切り替えられます）
              </p>
              <div className="mt-2 flex flex-wrap justify-center gap-2">
                {REST_DURATION_OPTIONS.map((option) => {
                  const selected = restDuration === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setRestDuration(option.id)}
                      className={`cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors ${
                        selected
                          ? 'border-tobari-accent-plus bg-tobari-chip-active-bg text-tobari-chip-active-text'
                          : 'border-tobari-border bg-tobari-surface/75 text-tobari-text-secondary hover:text-tobari-text-primary'
                      }`}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-6 flex w-full flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:justify-center">
              {isPlus && effectiveSound !== 'none' && (
                <button
                  type="button"
                  onClick={() => setAmbientPlaying(!ambientPlaying)}
                  className="cursor-pointer rounded-full border border-tobari-accent-plus/70 bg-tobari-surface/85 px-5 py-2.5 text-xs font-medium text-tobari-accent-plus transition-colors hover:border-tobari-accent-plus"
                >
                  {ambientPlaying
                    ? `環境音（${soundLabel}）を止める`
                    : `環境音（${soundLabel}）を鳴らす`}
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
                幕を下ろしたまま「濾過」へ
              </button>
              <button
                type="button"
                onClick={raiseCurtain}
                className="cursor-pointer rounded-full border border-tobari-border-strong bg-tobari-surface/85 px-5 py-2.5 text-xs font-medium text-tobari-text-primary transition-colors hover:border-tobari-accent-plus"
              >
                帳を上げる（通常へ戻る）
              </button>
            </div>
          </div>
        </CurtainVeilSurface>
      </div>
    </>
  );
}
