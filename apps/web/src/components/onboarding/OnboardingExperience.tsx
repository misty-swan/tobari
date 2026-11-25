import { useCallback, useEffect, useRef, useState } from 'react';

import { useReducedMotion } from '../../hooks/useReducedMotion';
import { getCurtainDragHint, shouldCommitCurtainToggle } from '../../lib/curtainData';
import type { TobariTab } from '../../stores/appStore';
import { useCurtainStore } from '../../stores/curtainStore';
import { CurtainVeilSurface } from '../curtain/CurtainVeilSurface';
import { MoonPhaseIcon } from '../curtain/MoonPhaseIcon';
import { WashiTexture } from '../curtain/WashiTexture';

interface OnboardingExperienceProps {
  isReplay?: boolean;
  onComplete: (initialTab?: TobariTab) => void;
}

const ACT1_LINES = [
  '空間をそっと仕切る、ひとひらの幕。',
  '夕暮れが世界をやさしく包み込むさまを、',
  '古来、日本人は「夜の帳が下りる」と呼びました。',
  'それは、誰かを拒絶する壁ではなく、',
  '昼の喧騒と、静かな自分のあいだに引く、',
  'やわらかな境界線のことです。',
] as const;

const ACT2_LINES = [
  '返さなければいけない連絡。',
  '少しだけ重たい言葉。',
  '誰のことも嫌いではないけれど、今はただ休みたい夜。',
  '『帳』は、届いた言葉のトゲをそっと漉（こ）し、',
  '角の立たない返事を代わりに整え、',
  'あなたが安心して気配を休めるための道具です。',
] as const;

const ACT2_PILLARS = [
  {
    name: '濾過（ろか）',
    detail: 'スクショや長文のトゲを抜き、角の立たない返信案3つを整えます',
  },
  {
    name: '帳（とばり）',
    detail: '上から幕を引き下ろし、連絡から離れて心を休める静養モードです',
  },
  {
    name: '結び・お暇',
    detail: '親しい人への静養共有と、会話から自然に抜けるお暇タイマーを備えます',
  },
] as const;

export function OnboardingExperience({
  isReplay = false,
  onComplete,
}: OnboardingExperienceProps) {
  const reducedMotion = useReducedMotion();
  const lowerCurtain = useCurtainStore((state) => state.lowerCurtain);

  const [act, setAct] = useState<1 | 2 | 3>(1);
  const [act3Lowered, setAct3Lowered] = useState(false);
  const [isSwiping, setIsSwiping] = useState(false);

  const swipeAreaRef = useRef<HTMLElement | null>(null);
  const veilRef = useRef<HTMLDivElement | null>(null);
  const act3DragHintRef = useRef<HTMLParagraphElement | null>(null);
  const dragRef = useRef<{
    active: boolean;
    pointerId: number;
    startY: number;
    lastY: number;
    lastTime: number;
    velocity: number;
    progress: number;
    rafId: number | null;
  }>({
    active: false,
    pointerId: -1,
    startY: 0,
    lastY: 0,
    lastTime: 0,
    velocity: 0,
    progress: 0,
    rafId: null,
  });

  useEffect(() => {
    const drag = dragRef.current;
    return () => {
      if (drag.rafId !== null) {
        window.cancelAnimationFrame(drag.rafId);
      }
    };
  }, []);

  const commitLowerCurtain = useCallback(() => {
    lowerCurtain({ expandSanctuary: false });
    setAct3Lowered(true);
    setIsSwiping(false);
  }, [lowerCurtain]);

  const applyVeilTransform = useCallback(
    (progress: number, velocity = 0, showDragHint = false) => {
      const veil = veilRef.current;
      if (!veil) {
        return;
      }
      const clamped = Math.max(0, Math.min(1, progress));
      const offsetPct = (-1 + clamped) * 100;
      veil.style.transform = `translate3d(0, ${offsetPct.toFixed(2)}%, 0)`;
      veil.style.opacity = clamped > 0.01 ? '1' : '0';

      if (showDragHint && act3DragHintRef.current) {
        act3DragHintRef.current.textContent = getCurtainDragHint(clamped, velocity, true);
      }
    },
    [],
  );

  const handleAct3PointerDown = (event: React.PointerEvent<HTMLElement>) => {
    if (act3Lowered || event.button > 0) {
      return;
    }
    const target = event.currentTarget;
    if (typeof target.setPointerCapture === 'function') {
      try {
        target.setPointerCapture(event.pointerId);
      } catch {
        // Ignore synthetic pointer capture errors.
      }
    }

    const now = performance.now();
    dragRef.current = {
      active: true,
      pointerId: event.pointerId,
      startY: event.clientY,
      lastY: event.clientY,
      lastTime: now,
      velocity: 0,
      progress: 0,
      rafId: dragRef.current.rafId,
    };
    setIsSwiping(true);
  };

  const handleAct3PointerMove = (event: React.PointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag.active || drag.pointerId !== event.pointerId || act3Lowered) {
      return;
    }

    const areaHeight = swipeAreaRef.current?.clientHeight || window.innerHeight || 560;
    const distance = Math.max(220, areaHeight * 0.55);
    const deltaY = Math.max(0, event.clientY - drag.startY);
    const nextProgress = Math.max(0, Math.min(1, deltaY / distance));

    const now = performance.now();
    const dt = Math.max(1, now - drag.lastTime);
    drag.velocity = (event.clientY - drag.lastY) / dt;
    drag.lastY = event.clientY;
    drag.lastTime = now;
    drag.progress = nextProgress;

    if (drag.rafId === null) {
      drag.rafId = window.requestAnimationFrame(() => {
        dragRef.current.rafId = null;
        applyVeilTransform(dragRef.current.progress, dragRef.current.velocity, true);
      });
    }
  };

  const handleAct3PointerEnd = (event: React.PointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag.active || drag.pointerId !== event.pointerId) {
      return;
    }
    drag.active = false;
    if (drag.rafId !== null) {
      window.cancelAnimationFrame(drag.rafId);
      drag.rafId = null;
    }

    if (shouldCommitCurtainToggle(drag.progress, drag.velocity, true)) {
      applyVeilTransform(1);
      commitLowerCurtain();
    } else {
      drag.progress = 0;
      applyVeilTransform(0);
      setIsSwiping(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="帳とは — 導入の物語"
      className="fixed inset-0 z-50 flex flex-col bg-[#111317] text-[#EAE7E1]"
    >
      {/* Top bar with act indicator & skip */}
      <header className="relative z-20 flex items-center justify-between px-6 pt-[max(1.25rem,env(safe-area-inset-top))] pb-3">
        <div role="img" className="flex items-center gap-2" aria-label={`第${act}幕 / 全3幕`}>
          {[1, 2, 3].map((step) => (
            <span
              key={step}
              className={`h-1.5 rounded-full transition-all duration-300 ${
                step === act ? 'w-6 bg-[#C8A878]' : 'w-1.5 bg-[#9499A3]/45'
              }`}
            />
          ))}
        </div>

        <button
          type="button"
          onClick={() => onComplete()}
          className="cursor-pointer rounded-full border border-[#EAE7E1]/20 bg-[#1B1F26]/80 px-3.5 py-1.5 text-xs text-[#EAE7E1] transition-colors hover:border-[#C8A878]"
        >
          {isReplay ? '閉じる' : 'スキップ'}
        </button>
      </header>

      <main className="flex flex-1 flex-col">
        {act === 1 && (
          <section
            key="act-1"
            className="relative flex flex-1 flex-col items-center justify-between px-6 pt-4 pb-[max(2rem,env(safe-area-inset-bottom))]"
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_35%,rgba(126,161,178,0.08),transparent_65%)]"
            />

            <div className="relative z-10 flex w-full max-w-2xl flex-1 items-center justify-center py-4">
              <div className="sm:writing-vertical-rl flex flex-col items-center gap-6 sm:h-[26rem] sm:items-start sm:gap-5">
                <h1 className="font-serif text-3xl font-medium tracking-[0.22em] text-[#EAE7E1] sm:text-4xl">
                  帳<span className="text-base font-normal text-[#9499A3]">（とばり）</span>
                </h1>

                <div className="space-y-2.5 text-center font-serif text-sm leading-[1.95] tracking-[0.14em] text-[#EAE7E1]/95 sm:space-y-0 sm:space-x-3 sm:text-left sm:text-base sm:leading-[2.15] sm:tracking-[0.18em]">
                  {ACT1_LINES.map((line) => (
                    <p key={line}>{line}</p>
                  ))}
                </div>
              </div>
            </div>

            <div className="relative z-10 flex w-full max-w-md justify-center pt-4">
              <button
                type="button"
                onClick={() => setAct(2)}
                className="cursor-pointer rounded-full border border-[#EAE7E1]/25 bg-[#1B1F26] px-7 py-2.5 font-serif text-sm tracking-[0.14em] text-[#EAE7E1] transition-colors hover:border-[#C8A878]"
              >
                つづきへ
              </button>
            </div>
          </section>
        )}

        {act === 2 && (
          <section
            key="act-2"
            className="tobari-fade-in relative flex flex-1 flex-col items-center justify-between overflow-hidden px-6 pt-6 pb-[max(2rem,env(safe-area-inset-bottom))]"
          >
            {/* Ai-nezumi gradient and unified top curtain valance motif */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,rgba(45,62,84,0.34)_0%,rgba(17,19,23,0)_58%)]"
            />
            <div
              aria-hidden="true"
              className="tobari-curtain-valance pointer-events-none absolute inset-x-0 top-0 h-14 overflow-hidden border-b border-[rgba(200,168,120,0.32)] bg-[rgba(24,30,42,0.78)] backdrop-blur-md"
            >
              <WashiTexture className="text-[#EAE7E1]" texture="washi" />
              <div className="absolute inset-x-0 bottom-1.5 flex justify-center">
                <span className="h-1 w-10 rounded-full bg-[#EAE7E1]/25" />
              </div>
            </div>

            <div className="relative z-10 my-auto w-full max-w-lg space-y-5 pt-14">
              <h2 className="font-serif text-xl leading-relaxed font-medium tracking-[0.08em] text-[#EAE7E1] sm:text-2xl">
                つながり続ける毎日に、ひと呼吸の余白を。
              </h2>

              <div className="space-y-2.5 text-sm leading-[1.95] text-[#EAE7E1]/90 sm:text-base">
                {ACT2_LINES.map((line) => (
                  <p key={line}>{line}</p>
                ))}
              </div>

              <p className="border-l-2 border-[#C8A878]/70 pl-3.5 font-serif text-xs leading-relaxed tracking-[0.06em] text-[#C8A878] sm:text-sm">
                預けた画面や言葉は、どこにも残さずすぐ消えます。
              </p>

              <div className="grid gap-2 pt-1 sm:grid-cols-3">
                {ACT2_PILLARS.map((pillar) => (
                  <div
                    key={pillar.name}
                    className="rounded-2xl border border-[#EAE7E1]/12 bg-[#1B1F26]/75 px-3.5 py-2.5"
                  >
                    <p className="font-serif text-xs font-medium tracking-[0.06em] text-[#C8A878]">
                      {pillar.name}
                    </p>
                    <p className="mt-1 text-[11px] leading-relaxed text-[#EAE7E1]/85">
                      {pillar.detail}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            <div className="relative z-10 flex w-full max-w-md items-center justify-between gap-3 pt-4">
              <button
                type="button"
                onClick={() => setAct(1)}
                className="cursor-pointer rounded-full border border-[#EAE7E1]/20 px-4 py-2 text-xs text-[#9499A3] transition-colors hover:text-[#EAE7E1]"
              >
                戻る
              </button>
              <button
                type="button"
                onClick={() => setAct(3)}
                className="cursor-pointer rounded-full bg-[#C8A878] px-6 py-2.5 font-serif text-sm font-medium tracking-[0.08em] text-[#111317] transition-opacity hover:opacity-90"
              >
                帳を下ろしてみる
              </button>
            </div>
          </section>
        )}

        {act === 3 && (
          <section
            key="act-3"
            ref={swipeAreaRef}
            onPointerDown={handleAct3PointerDown}
            onPointerMove={handleAct3PointerMove}
            onPointerUp={handleAct3PointerEnd}
            onPointerCancel={handleAct3PointerEnd}
            className="tobari-fade-in relative flex flex-1 flex-col items-center justify-between overflow-hidden px-6 pt-4 pb-[max(2rem,env(safe-area-inset-bottom))] touch-none select-none"
          >
            {/* Preview of the home curtain screen behind the veil */}
            <div className="relative z-0 my-auto w-full max-w-md rounded-3xl border border-tobari-border bg-tobari-surface p-6 text-tobari-text-primary shadow-xl">
              <div className="flex items-center justify-between">
                <span className="text-xs tracking-[0.16em] text-tobari-text-secondary">
                  HOME · 帳
                </span>
                <MoonPhaseIcon level={3} className="h-5 w-5 text-tobari-accent-plus" />
              </div>
              <p className="mt-4 font-serif text-lg font-medium">
                今夜は静かに過ごしています
              </p>
              <p className="mt-1.5 text-xs leading-relaxed text-tobari-text-secondary">
                上から指をすべらせると、半透明の幕が下りて静養モードに入ります。
              </p>
              <div className="mt-5 flex gap-2">
                <span className="rounded-full border border-tobari-border px-3 py-1 text-[11px] text-tobari-text-secondary">
                  濾過（1日3回無料）
                </span>
                <span className="rounded-full border border-tobari-border px-3 py-1 text-[11px] text-tobari-text-secondary">
                  登録不要で利用可
                </span>
              </div>
            </div>

            {/* Downward light guide before lowering */}
            {!act3Lowered && (
              <div className="pointer-events-none absolute inset-x-0 top-5 z-10 flex flex-col items-center gap-2">
                <div className="h-1.5 w-12 rounded-full bg-[#C8A878]/90" />
                {!reducedMotion && (
                  <div className="tobari-pull-cue h-9 w-[2px] rounded-full bg-gradient-to-b from-[#C8A878] to-transparent" />
                )}
                <p
                  ref={act3DragHintRef}
                  className="rounded-full border border-[#EAE7E1]/15 bg-[#111317]/88 px-4 py-1.5 text-xs tracking-[0.08em] text-[#EAE7E1]"
                >
                  {isSwiping ? 'さらに下へ引く…' : '上端から下へスワイプして帳を下ろす'}
                </p>
              </div>
            )}

            {/* 60fps swipeable translucent curtain veil unified with home sanctuary curtain */}
            <div
              ref={veilRef}
              style={{
                transform: act3Lowered ? 'translate3d(0, 0, 0)' : 'translate3d(0, -100%, 0)',
                opacity: act3Lowered ? 1 : 0,
                transition: isSwiping
                  ? 'none'
                  : 'transform var(--tobari-duration-curtain) var(--tobari-ease-curtain), opacity var(--tobari-duration-standard) var(--tobari-ease-silk)',
              }}
              className="pointer-events-none absolute inset-0 z-20 flex flex-col"
            >
              <CurtainVeilSurface
                forceDark
                texture="washi"
                className="flex-1"
                hemSlot={
                  <div className="flex flex-col items-center gap-1 px-6 py-3">
                    <span className="h-1.5 w-12 rounded-full bg-[#EAE7E1]/28" />
                  </div>
                }
              >
                <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
                  {act3Lowered && (
                    <div className="tobari-fade-in relative z-10 max-w-sm space-y-4">
                      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-[#EAE7E1]/20 bg-[#1B1F26]/75 text-[#C8A878]">
                        <MoonPhaseIcon level={3} className="h-7 w-7" />
                      </div>
                      <p className="font-serif text-2xl font-medium tracking-[0.12em] text-[#EAE7E1]">
                        帳が下りました。
                      </p>
                      <p className="text-sm leading-relaxed text-[#EAE7E1]/90">
                        ここでは、急いで返事をしなくて大丈夫です。
                      </p>
                    </div>
                  )}
                </div>
              </CurtainVeilSurface>
            </div>

            {/* Bottom controls (accessible button + finish CTA) */}
            <div className="relative z-30 flex w-full max-w-md flex-wrap justify-center gap-2.5 pt-4">
              {act3Lowered ? (
                <>
                  <button
                    type="button"
                    onClick={() => onComplete('curtain')}
                    className="cursor-pointer rounded-full bg-[#C8A878] px-7 py-3 font-serif text-sm font-medium tracking-[0.1em] text-[#111317] shadow-lg transition-opacity hover:opacity-90"
                  >
                    ホーム（帳）へ進む
                  </button>
                  <button
                    type="button"
                    onClick={() => onComplete('filter')}
                    className="cursor-pointer rounded-full border border-[#EAE7E1]/30 bg-[#1B1F26]/90 px-5 py-3 text-xs font-medium tracking-[0.06em] text-[#EAE7E1] transition-colors hover:border-[#C8A878]"
                  >
                    さっそく連絡を「濾過」してみる
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    applyVeilTransform(1);
                    commitLowerCurtain();
                  }}
                  className="cursor-pointer rounded-full border border-[#EAE7E1]/25 bg-[#1B1F26]/90 px-6 py-2.5 text-xs font-medium tracking-[0.06em] text-[#EAE7E1] transition-colors hover:border-[#C8A878]"
                >
                  ボタンで帳を下ろしてみる
                </button>
              )}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
