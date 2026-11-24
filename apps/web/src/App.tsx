import { useEffect, useState, type MouseEvent } from 'react';
import { motion } from 'framer-motion';

import { fetchHealth } from './api/client';
import type { HealthResponse, SseFilterResultEvent } from './api/types';
import { AccountDeletionPage } from './pages/legal/AccountDeletionPage';
import { LEGAL_LINKS } from './pages/legal/legalData';
import { PrivacyPage } from './pages/legal/PrivacyPage';
import { TermsPage } from './pages/legal/TermsPage';
import { TokushohoPage } from './pages/legal/TokushohoPage';
import { applyThemeToDocument, useThemeStore } from './stores/themeStore';

type HealthCheckState =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'ok'; payload: HealthResponse }
  | { status: 'unreachable' };

interface UrgencyTokenSample {
  urgency: SseFilterResultEvent['urgency'];
  label: SseFilterResultEvent['urgency_label'];
  colorClass: string;
}

const URGENCY_SAMPLES: readonly UrgencyTokenSample[] = [
  {
    urgency: 'high',
    label: '今すぐ確認',
    colorClass: 'border-tobari-urgency-high text-tobari-urgency-high',
  },
  {
    urgency: 'medium',
    label: '今日中でOK',
    colorClass: 'border-tobari-urgency-medium text-tobari-urgency-medium',
  },
  {
    urgency: 'low',
    label: '急ぎではない',
    colorClass: 'border-tobari-urgency-low text-tobari-urgency-low',
  },
];

function normalizePath(pathname: string): string {
  const trimmed = pathname.replace(/\/+$/, '');
  return trimmed === '' ? '/' : trimmed;
}

function isModifiedClick(event: MouseEvent<HTMLAnchorElement>): boolean {
  return (
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  );
}

export function App() {
  const theme = useThemeStore((state) => state.theme);
  const toggleTheme = useThemeStore((state) => state.toggleTheme);
  const [healthState, setHealthState] = useState<HealthCheckState>({ status: 'idle' });
  const [currentPath, setCurrentPath] = useState<string>(() =>
    typeof window === 'undefined' ? '/' : normalizePath(window.location.pathname),
  );

  useEffect(() => {
    applyThemeToDocument(theme);
  }, [theme]);

  useEffect(() => {
    const handlePopState = () => {
      setCurrentPath(normalizePath(window.location.pathname));
    };
    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  const navigate = (nextPath: string) => {
    const normalized = normalizePath(nextPath);
    if (normalized !== currentPath) {
      window.history.pushState(null, '', normalized);
      setCurrentPath(normalized);
    }
    window.scrollTo({ top: 0 });
  };

  if (currentPath === '/legal/terms') {
    return <TermsPage onNavigate={navigate} />;
  }
  if (currentPath === '/legal/privacy') {
    return <PrivacyPage onNavigate={navigate} />;
  }
  if (currentPath === '/legal/tokushoho') {
    return <TokushohoPage onNavigate={navigate} />;
  }
  if (currentPath === '/legal/account-deletion') {
    return <AccountDeletionPage onNavigate={navigate} />;
  }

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
    navigate(path);
  };

  return (
    <div className="min-h-dvh bg-tobari-bg px-6 pt-[max(2rem,env(safe-area-inset-top))] pb-[max(2.5rem,env(safe-area-inset-bottom))] text-tobari-text-primary">
      <motion.main
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
        className="mx-auto flex max-w-xl flex-col gap-8"
      >
        <header className="flex items-start justify-between gap-4 border-b border-tobari-border pb-6">
          <div>
            <p className="text-xs tracking-[0.22em] text-tobari-text-secondary">
              TOBARI FOUNDATION · WEEK 1
            </p>
            <h1 className="mt-2 font-serif text-3xl font-medium tracking-[0.08em]">
              帳 <span className="text-lg font-normal text-tobari-text-secondary">- tobari</span>
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-tobari-text-secondary">
              誰かを拒まず、静かに自分へ戻る。
            </p>
          </div>

          <button
            type="button"
            onClick={toggleTheme}
            className="shrink-0 cursor-pointer rounded-full border border-tobari-border bg-tobari-surface px-4 py-2 text-xs font-medium text-tobari-text-primary transition-colors hover:border-tobari-accent-plus"
          >
            {theme === 'dark' ? '昼の帳へ' : '夜の帳へ'}
          </button>
        </header>

        <section className="rounded-2xl border border-tobari-border bg-tobari-surface p-6">
          <h2 className="font-serif text-lg font-medium tracking-[0.06em]">
            明暗トークン＆緊急度バッジ（WCAG AA）
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-tobari-text-secondary">
            現在表示中のテーマ：
            <span className="ml-1 font-medium text-tobari-text-primary">
              {theme === 'dark' ? '夜の帳（墨色）' : '昼の帳（和紙）'}
            </span>
          </p>

          <div className="mt-4 flex flex-wrap gap-2.5">
            {URGENCY_SAMPLES.map((sample) => (
              <span
                key={sample.urgency}
                className={`inline-flex items-center rounded-full border bg-tobari-surface px-3.5 py-1 text-xs font-medium ${sample.colorClass}`}
              >
                {sample.label}
              </span>
            ))}
          </div>
        </section>

        <section className="rounded-2xl border border-tobari-border bg-tobari-surface p-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-serif text-lg font-medium tracking-[0.06em]">
                バックエンド疎通基盤
              </h2>
              <p className="mt-1 text-xs text-tobari-text-secondary">
                OpenAPI 3.1 スキーマから自動生成された型で <code className="font-mono">/healthz</code> を検証します。
              </p>
            </div>
            <button
              type="button"
              onClick={handleCheckHealth}
              disabled={healthState.status === 'checking'}
              className="cursor-pointer rounded-full border border-tobari-border px-4 py-1.5 text-xs font-medium text-tobari-text-primary transition-colors hover:border-tobari-accent-plus disabled:opacity-50"
            >
              {healthState.status === 'checking' ? '確認中…' : '疎通を確認'}
            </button>
          </div>

          {healthState.status === 'ok' && (
            <p className="mt-4 text-xs text-tobari-urgency-low">
              接続正常（status: {healthState.payload.status}, db: {healthState.payload.db}）
            </p>
          )}
          {healthState.status === 'unreachable' && (
            <p className="mt-4 text-xs text-tobari-urgency-high">
              API サーバーに接続できません（ローカル未起動または URL 未設定）。
            </p>
          )}
        </section>

        <footer className="border-t border-tobari-border pt-6">
          <nav aria-label="法的情報・ポリシー">
            <ul className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-tobari-text-secondary">
              {LEGAL_LINKS.map((item) => (
                <li key={item.path}>
                  <a
                    href={item.path}
                    onClick={(event) => handleLegalLinkClick(event, item.path)}
                    className="underline decoration-tobari-border underline-offset-4 transition-colors hover:text-tobari-text-primary hover:decoration-tobari-accent-plus"
                  >
                    {item.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </footer>
      </motion.main>
    </div>
  );
}

export default App;
