import { useCallback, useEffect, useRef, useState } from 'react';

import {
  ApiRequestError,
  fetchQuota,
  refineTobariReply,
  streamTobariFilter,
} from '../../api/client';
import type { RefineAdjustment, ReplyOption } from '../../api/types';
import { getAuthAccessToken } from '../../lib/deviceId';
import {
  copyTextToClipboard,
  formatJstResetTime,
  validateFilterImage,
} from '../../lib/filterData';
import { useAppStore } from '../../stores/appStore';
import { useAuthStore } from '../../stores/authStore';
import { useFilterStore } from '../../stores/filterStore';
import { AiConsentModal } from './AiConsentModal';
import { FilterInputSection } from './FilterInputSection';
import { FilterReplyCards } from './FilterReplyCards';
import { FilterStageOneCard } from './FilterStageOneCard';

interface FilterTabProps {
  onNavigatePath: (path: string) => void;
}

export function FilterTab({ onNavigatePath }: FilterTabProps) {
  const aiConsentGranted = useAppStore((state) => state.aiConsentGranted);
  const grantAiConsent = useAppStore((state) => state.grantAiConsent);
  const pendingSampleScenarioId = useAppStore((state) => state.pendingSampleScenarioId);
  const setPendingSampleScenarioId = useAppStore((state) => state.setPendingSampleScenarioId);
  const showToast = useAppStore((state) => state.showToast);
  const openPlusSheet = useAppStore((state) => state.openPlusSheet);
  const authUserId = useAuthStore((state) => state.user?.id ?? null);
  const syncTrialCountsFromQuota = useAuthStore((state) => state.syncTrialCountsFromQuota);

  const imageFile = useFilterStore((state) => state.imageFile);
  const imageName = useFilterStore((state) => state.imageName);
  const text = useFilterStore((state) => state.text);
  const phase = useFilterStore((state) => state.phase);
  const filterResult = useFilterStore((state) => state.filterResult);
  const replyResult = useFilterStore((state) => state.replyResult);
  const selectedStyle = useFilterStore((state) => state.selectedStyle);
  const hadImageInRun = useFilterStore((state) => state.hadImageInRun);
  const refiningAdjustment = useFilterStore((state) => state.refiningAdjustment);
  const error = useFilterStore((state) => state.error);
  const quota = useFilterStore((state) => state.quota);
  const isSamplePreview = useFilterStore((state) => state.isSamplePreview);

  const setImage = useFilterStore((state) => state.setImage);
  const revokeImageOnly = useFilterStore((state) => state.revokeImageOnly);
  const setText = useFilterStore((state) => state.setText);
  const setSelectedStyle = useFilterStore((state) => state.setSelectedStyle);
  const loadSampleScenario = useFilterStore((state) => state.loadSampleScenario);
  const clearSamplePreview = useFilterStore((state) => state.clearSamplePreview);
  const beginFilterRun = useFilterStore((state) => state.beginFilterRun);
  const applyMeta = useFilterStore((state) => state.applyMeta);
  const applyFilterResult = useFilterStore((state) => state.applyFilterResult);
  const applyReplyResult = useFilterStore((state) => state.applyReplyResult);
  const completeFilterRun = useFilterStore((state) => state.completeFilterRun);
  const failFilterRun = useFilterStore((state) => state.failFilterRun);
  const cancelFilterRun = useFilterStore((state) => state.cancelFilterRun);
  const setRefiningAdjustment = useFilterStore((state) => state.setRefiningAdjustment);
  const applyRefinedReply = useFilterStore((state) => state.applyRefinedReply);
  const setQuotaLoading = useFilterStore((state) => state.setQuotaLoading);
  const setQuotaReady = useFilterStore((state) => state.setQuotaReady);
  const setQuotaOffline = useFilterStore((state) => state.setQuotaOffline);

  const [consentOpen, setConsentOpen] = useState(false);
  const [clipboardHint, setClipboardHint] = useState<string | null>(null);
  const pendingAfterConsentRef = useRef(false);
  const streamAbortRef = useRef<AbortController | null>(null);

  const refreshQuota = useCallback(
    async (signal?: AbortSignal) => {
      setQuotaLoading();
      try {
        const nextQuota = await fetchQuota({ signal });
        setQuotaReady(nextQuota);
        syncTrialCountsFromQuota(nextQuota);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        setQuotaOffline();
      }
    },
    [setQuotaLoading, setQuotaReady, setQuotaOffline, syncTrialCountsFromQuota],
  );

  useEffect(() => {
    const controller = new AbortController();
    void refreshQuota(controller.signal);
    return () => {
      controller.abort();
    };
  }, [refreshQuota, authUserId]);

  useEffect(() => {
    if (!pendingSampleScenarioId) {
      return;
    }
    loadSampleScenario(pendingSampleScenarioId);
    setPendingSampleScenarioId(null);
  }, [pendingSampleScenarioId, loadSampleScenario, setPendingSampleScenarioId]);

  useEffect(() => {
    const handlePageHide = () => {
      streamAbortRef.current?.abort();
      useFilterStore.getState().revokeImageOnly();
    };
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      streamAbortRef.current?.abort();
      useFilterStore.getState().revokeImageOnly();
    };
  }, []);

  const acceptImageBlob = useCallback(
    (blob: Blob, name?: string | null) => {
      const check = validateFilterImage(blob, name);
      if (!check.ok) {
        setClipboardHint(check.message);
        return false;
      }
      setClipboardHint(null);
      setImage(blob, name);
      return true;
    },
    [setImage],
  );

  // Support global Cmd/Ctrl+V paste when Filter tab is active (screenshots or text).
  useEffect(() => {
    const handleWindowPaste = (event: ClipboardEvent) => {
      if (useFilterStore.getState().phase === 'streaming_stage1') {
        return;
      }
      const items = event.clipboardData?.items;
      if (!items) {
        return;
      }
      for (const item of items) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            event.preventDefault();
            if (acceptImageBlob(file, file.name || 'pasted-screenshot.png')) {
              showToast('クリップボードの画像をセットしました。');
            }
            return;
          }
        }
      }
    };

    window.addEventListener('paste', handleWindowPaste);
    return () => {
      window.removeEventListener('paste', handleWindowPaste);
    };
  }, [acceptImageBlob, showToast]);

  const executeFilterStream = useCallback(async () => {
    const state = useFilterStore.getState();
    const hasImage = state.imageFile !== null;
    const trimmedText = state.text.trim();
    if (!hasImage && trimmedText === '') {
      return;
    }

    streamAbortRef.current?.abort();
    const controller = new AbortController();
    streamAbortRef.current = controller;

    beginFilterRun(hasImage);
    setClipboardHint(null);

    let receivedStreamError = false;
    let receivedDone = false;

    try {
      await streamTobariFilter(
        {
          image: state.imageFile,
          imageName: state.imageName,
          text: trimmedText,
          relationship: state.relationship,
          stance: state.stance,
        },
        {
          onMeta: (meta) => applyMeta(meta),
          onFilterResult: (res) => applyFilterResult(res),
          onReplyResult: (res) => applyReplyResult(res),
          onDone: () => {
            receivedDone = true;
            completeFilterRun();
            void refreshQuota();
          },
          onStreamError: (err) => {
            receivedStreamError = true;
            failFilterRun({
              status: null,
              code: err.code,
              message: err.message,
              quotaConsumed: false,
            });
          },
        },
        {
          signal: controller.signal,
        },
      );

      if (!receivedStreamError && !receivedDone && !controller.signal.aborted) {
        failFilterRun({
          status: null,
          code: 'STREAM_INTERRUPTED',
          message: '応答ストリームが途中で終了しました。もう一度お試しください。',
          quotaConsumed: false,
        });
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        cancelFilterRun();
        return;
      }

      if (err instanceof ApiRequestError) {
        failFilterRun({
          status: err.status,
          code: err.code,
          message: err.message,
          quotaConsumed: false,
        });
        if (err.status === 429 && err.code === 'QUOTA_EXCEEDED') {
          void refreshQuota();
        }
        return;
      }

      failFilterRun({
        status: null,
        code: 'NETWORK_ERROR',
        message: 'サーバーへ接続できませんでした。通信環境または API 起動状態をご確認ください。',
        quotaConsumed: false,
      });
    } finally {
      if (streamAbortRef.current === controller) {
        streamAbortRef.current = null;
      }
    }
  }, [
    beginFilterRun,
    applyMeta,
    applyFilterResult,
    applyReplyResult,
    completeFilterRun,
    failFilterRun,
    cancelFilterRun,
    refreshQuota,
  ]);

  const handleSubmit = () => {
    if (!aiConsentGranted) {
      pendingAfterConsentRef.current = true;
      setConsentOpen(true);
      return;
    }
    void executeFilterStream();
  };

  const handleConsentConfirm = () => {
    grantAiConsent();
    setConsentOpen(false);
    if (pendingAfterConsentRef.current) {
      pendingAfterConsentRef.current = false;
      void executeFilterStream();
    }
  };

  const handleConsentCancel = () => {
    pendingAfterConsentRef.current = false;
    setConsentOpen(false);
  };

  const handlePasteButton = async () => {
    setClipboardHint(null);

    if (typeof navigator === 'undefined' || !navigator.clipboard) {
      setClipboardHint('このブラウザでは自動貼り付けが利用できません。下の欄へ直接ペーストするか画像をお選びください。');
      return;
    }

    if (typeof navigator.clipboard.read === 'function') {
      try {
        const items = await navigator.clipboard.read();
        for (const item of items) {
          const imageType = item.types.find((type) => type.startsWith('image/'));
          if (imageType) {
            const blob = await item.getType(imageType);
            if (acceptImageBlob(blob, 'clipboard-image.png')) {
              showToast('クリップボードの画像を読み込みました。');
            }
            return;
          }
        }
      } catch {
        // Fall back to readText() below when image clipboard permission is declined/unsupported.
      }
    }

    if (typeof navigator.clipboard.readText === 'function') {
      try {
        const clipText = await navigator.clipboard.readText();
        if (clipText.trim() !== '') {
          setText(clipText.slice(0, 4000));
          showToast('クリップボードの文章を貼り付けました。');
          return;
        }
      } catch {
        setClipboardHint('クリップボードの読み取りが許可されていません。本文欄で長押し貼り付け、または「スクショ画像を選ぶ」をご利用ください。');
        return;
      }
    }

    setClipboardHint('クリップボード内に貼り付けられる画像・テキストが見つかりませんでした。');
  };

  const handleCopyReply = async (option: ReplyOption) => {
    const ok = await copyTextToClipboard(option.text);
    // Zero-Retention guarantee: explicitly drop any remaining image preview / blob upon copy.
    revokeImageOnly();
    if (ok) {
      showToast(
        hadImageInRun
          ? 'コピーしました。画像は破棄されました。'
          : 'コピーしました。入力内容は保存されていません。',
      );
    } else {
      showToast('コピーに失敗しました。文章を選択してコピーしてください。');
    }
  };

  const handleTapAdjustment = async (adjustment: RefineAdjustment) => {
    if (isSamplePreview) {
      showToast('サンプル表示中です。ご自身の文章を濾過するとトーン微調整も試せます。');
      return;
    }

    const token = getAuthAccessToken();
    const canUseRefine =
      token !== null &&
      quota !== null &&
      (quota.tier === 'plus' || quota.trial_refine_remaining > 0);

    if (!canUseRefine || !filterResult || !replyResult) {
      openPlusSheet('refine');
      return;
    }

    const activeOption =
      replyResult.replies.find((item) => item.style === selectedStyle) ??
      replyResult.replies[0];
    if (!activeOption) {
      return;
    }

    setRefiningAdjustment(adjustment);
    try {
      const refined = await refineTobariReply({
        summary: filterResult.summary,
        current_reply: activeOption.text,
        relationship: filterResult.detected_relationship,
        adjustment,
      });
      applyRefinedReply(activeOption.style, {
        text: refined.text,
        note: refined.note,
      });
      showToast('返信案のトーンを調整しました。');
      void refreshQuota();
    } catch (err) {
      setRefiningAdjustment(null);
      if (err instanceof ApiRequestError && err.status === 403) {
        openPlusSheet('refine');
        return;
      }
      showToast(
        err instanceof ApiRequestError
          ? err.message
          : 'トーン調整に失敗しました。少し時間をおいてお試しください。',
      );
    }
  };

  const isStreaming =
    phase === 'streaming_stage1' || phase === 'streaming_stage2';
  const canSubmit = imageFile !== null || text.trim() !== '';

  return (
    <div className="space-y-6">
      <FilterInputSection
        isStreaming={isStreaming}
        canSubmit={canSubmit}
        clipboardHint={clipboardHint}
        onSelectImageFile={(file) => {
          acceptImageBlob(file, file.name);
        }}
        onPasteFromClipboard={() => {
          void handlePasteButton();
        }}
        onSubmit={handleSubmit}
        onAbort={() => {
          streamAbortRef.current?.abort();
          cancelFilterRun();
          showToast('濾過を中断しました。');
        }}
      />

      {/* Initial streaming state before Stage 1 arrives */}
      {phase === 'streaming_stage1' && !filterResult && (
        <section
          aria-live="polite"
          className="rounded-3xl border border-tobari-border bg-tobari-surface p-6"
        >
          <p className="font-serif text-sm text-tobari-text-secondary">
            言葉のトゲを静かに漉しています…
          </p>
          <div className="mt-4 space-y-2.5">
            <div className="h-5 w-28 animate-pulse rounded-full bg-tobari-surface-subtle" />
            <div className="h-14 animate-pulse rounded-2xl bg-tobari-surface-subtle" />
          </div>
        </section>
      )}

      {/* Empty State Output Preview before first run */}
      {phase === 'idle' && !filterResult && !error && (
        <section
          aria-label="濾過結果の見本ガイド"
          className="rounded-3xl border border-tobari-border bg-tobari-surface p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-[11px] tracking-[0.16em] text-tobari-text-secondary">
                PREVIEW · 届く結果のながれ
              </p>
              <h2 className="mt-1 font-serif text-base font-medium text-tobari-text-primary">
                濾過すると、ここに2段階で届きます
              </h2>
            </div>
            <button
              type="button"
              onClick={() => loadSampleScenario('boss_urgent')}
              className="cursor-pointer rounded-full border border-tobari-accent-plus/70 bg-tobari-surface-subtle px-3.5 py-1.5 text-xs font-medium text-tobari-accent-plus transition-colors hover:border-tobari-accent-plus"
            >
              サンプルを表示してみる
            </button>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="rounded-2xl border border-tobari-border bg-tobari-surface-subtle p-4">
              <p className="text-[11px] font-medium text-tobari-accent-plus">
                第1段階（すぐに表示）
              </p>
              <p className="mt-1 text-xs font-medium text-tobari-text-primary">
                緊急度バッジ ＋ トゲ抜き要約
              </p>
              <p className="mt-1 text-xs leading-relaxed text-tobari-text-secondary">
                強い言い回しや感情を取り除き、「何が求められているか」の事実だけを1〜2文で整理します。
              </p>
            </div>
            <div className="rounded-2xl border border-tobari-border bg-tobari-surface-subtle p-4">
              <p className="text-[11px] font-medium text-tobari-accent-plus">
                第2段階（続いて表示）
              </p>
              <p className="mt-1 text-xs font-medium text-tobari-text-primary">
                そのまま使える返信案（3パターン）
              </p>
              <p className="mt-1 text-xs leading-relaxed text-tobari-text-secondary">
                「丁寧」「やわらかめ」「まずは保留」の3案から選んで1タップでコピーできます。
              </p>
            </div>
          </div>
        </section>
      )}

      {/* Sample Preview Notice Banner */}
      {isSamplePreview && filterResult && (
        <section
          aria-live="polite"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-tobari-accent-plus/50 bg-tobari-surface px-4 py-3 text-xs"
        >
          <p className="text-tobari-text-secondary">
            <strong className="font-medium text-tobari-accent-plus">サンプル表示中</strong>
            （外部送信なし · 本日の残り回数は消費されていません）
          </p>
          <button
            type="button"
            onClick={clearSamplePreview}
            className="cursor-pointer rounded-full border border-tobari-border px-3 py-1 text-[11px] text-tobari-text-primary transition-colors hover:border-tobari-accent-plus"
          >
            自分の文に切り替える
          </button>
        </section>
      )}

      {/* Stage 1 result */}
      {filterResult && <FilterStageOneCard result={filterResult} />}

      {/* Error banner (pre-stream 429/4xx or mid-stream event: error) */}
      {error && (
        <section
          role="alert"
          className="rounded-3xl border border-tobari-urgency-high/55 bg-tobari-surface p-5"
        >
          <p className="text-sm font-medium text-tobari-urgency-high">
            {error.message}
          </p>
          {error.code === 'QUOTA_EXCEEDED' ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-tobari-text-secondary">
              <span>
                次回リセット：{formatJstResetTime(quota?.reset_at)}
              </span>
              <button
                type="button"
                onClick={() => openPlusSheet('quota')}
                className="cursor-pointer rounded-full border border-tobari-accent-plus/70 px-3.5 py-1.5 text-xs font-medium text-tobari-accent-plus transition-colors hover:border-tobari-accent-plus"
              >
                帳・極を見る
              </button>
            </div>
          ) : (
            !error.quotaConsumed && (
              <p className="mt-1.5 text-xs text-tobari-text-secondary">
                ※ 本日の利用回数は消費されていません。
              </p>
            )
          )}
        </section>
      )}

      {/* Stage 2 reply options & refinement chips */}
      <FilterReplyCards
        isWaitingStage2={phase === 'streaming_stage2'}
        replyResult={replyResult}
        selectedStyle={selectedStyle}
        refiningAdjustment={refiningAdjustment}
        onSelectStyle={setSelectedStyle}
        onCopyReply={(option) => {
          void handleCopyReply(option);
        }}
        onTapAdjustment={(adjustment) => {
          void handleTapAdjustment(adjustment);
        }}
      />

      {imageName === null && phase === 'done' && (
        <p className="text-center text-[11px] text-tobari-text-secondary">
          零残存検証済み · サーバーおよび端末上の一時データは破棄されました
        </p>
      )}

      <AiConsentModal
        open={consentOpen}
        onConfirm={handleConsentConfirm}
        onCancel={handleConsentCancel}
        onOpenPrivacy={() => {
          pendingAfterConsentRef.current = false;
          setConsentOpen(false);
          onNavigatePath('/legal/privacy');
        }}
      />
    </div>
  );
}
