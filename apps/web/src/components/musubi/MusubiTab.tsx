import { useState, type MouseEvent } from 'react';

import { fetchHealth } from '../../api/client';
import type { HealthResponse } from '../../api/types';
import { LEGAL_LINKS } from '../../pages/legal/legalData';
import { useAppStore } from '../../stores/appStore';
import { useThemeStore } from '../../stores/themeStore';

interface MusubiTabProps {
  onNavigatePath: (path: string) => void;
}

type HealthCheckState =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'ok'; payload: HealthResponse }
  | { status: 'unreachable' };

function isModifiedClick(event: MouseEvent<HTMLAnchorElement>): boolean {
  return (
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  );
}

export function MusubiTab({ onNavigatePath }: MusubiTabProps) {
  const theme = useThemeStore((state) => state.theme);
  const setTheme = useThemeStore((state) => state.setTheme);

  const aiConsentGranted = useAppStore((state) => state.aiConsentGranted);
  const revokeAiConsent = useAppStore((state) => state.revokeAiConsent);
  const openOnboardingReplay = useAppStore((state) => state.openOnboardingReplay);
  const openPlusSheet = useAppStore((state) => state.openPlusSheet);
  const showToast = useAppStore((state) => state.showToast);

  const [healthState, setHealthState] = useState<HealthCheckState>({ status: 'idle' });

  const handleCheckHealth = async () => {
    setHealthState({ status: 'checking' });
    try {
      const payload = await fetchHealth();
      setHealthState({ status: 'ok', payload });
    } catch {
      setHealthState({ status: 'unreachable' });
    }
  };

  const handleLegalLinkClick = (event: MouseEvent<HTMLAnchorElement>, path: string) => {
    if (isModifiedClick(event)) {
      return;
    }
    event.preventDefault();
    onNavigatePath(path);
  };

  return (
    <div className="space-y-6">
      {/* Guest Status & Future Account / Musubi Preview */}
      <section className="rounded-3xl border border-tobari-border bg-tobari-surface p-6">
        <p className="text-[11px] tracking-[0.2em] text-tobari-text-secondary">
          MUSUBI &amp; SETTINGS · 結びと設定
        </p>
        <h1 className="mt-1.5 font-serif text-2xl font-medium tracking-[0.06em]">
          ゲストとして利用中
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-tobari-text-secondary">
          アカウント登録なしで「帳を下ろす」と「AI 濾過（1日3回）」をお使いいただけます。
        </p>

        <div className="mt-4 rounded-2xl border border-tobari-border bg-tobari-surface-subtle p-4 text-xs leading-relaxed text-tobari-text-secondary">
          <p className="font-medium text-tobari-text-primary">
            「結び」（ゆるい状態共有）＆ 初回登録お試し（Week 4 実装予定）
          </p>
          <p className="mt-1.5">
            親しい相手へ「いま帳を下ろしています」だけを共有するリンク機能と、初回登録特典（上位モデル『極』濾過3回＋微調整3回）は次フェーズで解放されます。
          </p>
        </div>

        <div className="mt-4 flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={() => openPlusSheet('feature')}
            className="cursor-pointer rounded-full border border-tobari-accent-plus/60 bg-tobari-surface-subtle px-4 py-2 text-xs font-medium text-tobari-accent-plus transition-colors hover:border-tobari-accent-plus"
          >
            帳・極（Tobari Plus）について
          </button>
        </div>
      </section>

      {/* Theme & Onboarding Replay */}
      <section className="rounded-3xl border border-tobari-border bg-tobari-surface p-6">
        <h2 className="font-serif text-base font-medium tracking-[0.04em]">
          表示と物語
        </h2>

        <div className="mt-4 grid grid-cols-2 gap-2.5">
          <button
            type="button"
            aria-pressed={theme === 'dark'}
            onClick={() => setTheme('dark')}
            className={`cursor-pointer rounded-2xl border px-4 py-3 text-left transition-colors ${
              theme === 'dark'
                ? 'border-tobari-accent-plus bg-tobari-chip-active-bg text-tobari-chip-active-text'
                : 'border-tobari-border bg-tobari-surface-subtle text-tobari-text-secondary hover:text-tobari-text-primary'
            }`}
          >
            <div className="text-xs font-medium">夜の帳</div>
            <div className="mt-0.5 text-[11px] opacity-85">深い墨色（標準）</div>
          </button>

          <button
            type="button"
            aria-pressed={theme === 'light'}
            onClick={() => setTheme('light')}
            className={`cursor-pointer rounded-2xl border px-4 py-3 text-left transition-colors ${
              theme === 'light'
                ? 'border-tobari-accent-plus bg-tobari-chip-active-bg text-tobari-chip-active-text'
                : 'border-tobari-border bg-tobari-surface-subtle text-tobari-text-secondary hover:text-tobari-text-primary'
            }`}
          >
            <div className="text-xs font-medium">昼の帳</div>
            <div className="mt-0.5 text-[11px] opacity-85">生成り和紙</div>
          </button>
        </div>

        <div className="mt-4 border-t border-tobari-border pt-4">
          <button
            type="button"
            onClick={openOnboardingReplay}
            className="cursor-pointer rounded-full border border-tobari-border bg-tobari-surface-subtle px-4 py-2 text-xs font-medium text-tobari-text-primary transition-colors hover:border-tobari-accent-plus"
          >
            帳の物語をもう一度見る
          </button>
        </div>
      </section>

      {/* Zero-Retention Privacy Policy & Consent */}
      <section className="rounded-3xl border border-tobari-border bg-tobari-surface p-6">
        <h2 className="font-serif text-base font-medium tracking-[0.04em]">
          零残存（Zero-Retention）の約束
        </h2>
        <ul className="mt-3 space-y-2 text-xs leading-relaxed text-tobari-text-secondary">
          <li>・預けたスクショ画像やメッセージ本文、AI が作成した返信案は自社サーバー・DB・端末ストレージに一切保存しません。</li>
          <li>・外部 AI 処理はモデル学習に使われない Google Gemini Paid Tier への一時送信のみ行い、完了後すぐ破棄します。</li>
        </ul>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-tobari-border pt-4 text-xs">
          <span className="text-tobari-text-secondary">
            外部 AI 一時送信への同意：
            <strong className="ml-1 font-medium text-tobari-text-primary">
              {aiConsentGranted ? '同意済み' : '未確認（初回濾過前に案内）'}
            </strong>
          </span>

          {aiConsentGranted && (
            <button
              type="button"
              onClick={() => {
                revokeAiConsent();
                showToast('外部 AI 送信の同意状態をリセットしました。');
              }}
              className="cursor-pointer rounded-full border border-tobari-border px-3 py-1 text-[11px] text-tobari-text-secondary transition-colors hover:text-tobari-text-primary"
            >
              同意をリセット
            </button>
          )}
        </div>
      </section>

      {/* Legal Links & Compact Health Check */}
      <section className="rounded-3xl border border-tobari-border bg-tobari-surface p-6">
        <h2 className="font-serif text-base font-medium tracking-[0.04em]">
          規約・運営情報・接続確認
        </h2>

        <nav aria-label="法的情報・ポリシー" className="mt-3.5">
          <ul className="flex flex-wrap gap-2">
            {LEGAL_LINKS.map((item) => (
              <li key={item.path}>
                <a
                  href={item.path}
                  onClick={(event) => handleLegalLinkClick(event, item.path)}
                  className="inline-block rounded-full border border-tobari-border bg-tobari-surface-subtle px-3.5 py-1.5 text-xs text-tobari-text-secondary transition-colors hover:border-tobari-accent-plus hover:text-tobari-text-primary"
                >
                  {item.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-tobari-border pt-4">
          <span className="text-xs text-tobari-text-secondary">
            バックエンド API 疎通確認（<code className="font-mono">/healthz</code>）
          </span>
          <button
            type="button"
            onClick={handleCheckHealth}
            disabled={healthState.status === 'checking'}
            className="cursor-pointer rounded-full border border-tobari-border px-3.5 py-1.5 text-xs text-tobari-text-primary transition-colors hover:border-tobari-accent-plus disabled:opacity-50"
          >
            {healthState.status === 'checking' ? '確認中…' : '疎通を確認'}
          </button>
        </div>

        {healthState.status === 'ok' && (
          <p className="mt-2.5 text-xs text-tobari-urgency-low">
            接続正常（status: {healthState.payload.status}, db: {healthState.payload.db}）
          </p>
        )}
        {healthState.status === 'unreachable' && (
          <p className="mt-2.5 text-xs text-tobari-urgency-high">
            API サーバーに接続できません（オフラインまたはローカル API 未起動）。
          </p>
        )}
      </section>
    </div>
  );
}
