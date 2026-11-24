import type { MouseEvent, ReactNode } from 'react';
import { motion } from 'framer-motion';

import { useThemeStore } from '../../stores/themeStore';
import { LEGAL_LINKS, LEGAL_META } from './legalData';

interface LegalLayoutProps {
  title: string;
  subtitle: string;
  currentPath: string;
  onNavigate: (path: string) => void;
  children: ReactNode;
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

export function LegalLayout({
  title,
  subtitle,
  currentPath,
  onNavigate,
  children,
}: LegalLayoutProps) {
  const theme = useThemeStore((state) => state.theme);
  const toggleTheme = useThemeStore((state) => state.toggleTheme);

  const handleLinkClick = (event: MouseEvent<HTMLAnchorElement>, path: string) => {
    if (isModifiedClick(event)) {
      return;
    }
    event.preventDefault();
    onNavigate(path);
  };

  return (
    <div className="min-h-dvh bg-tobari-bg px-6 pt-[max(2rem,env(safe-area-inset-top))] pb-[max(3rem,env(safe-area-inset-bottom))] text-tobari-text-primary">
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
        className="mx-auto flex max-w-2xl flex-col gap-8"
      >
        <nav
          aria-label="ページ上部ナビゲーション"
          className="flex items-center justify-between gap-4 border-b border-tobari-border pb-4"
        >
          <a
            href="/"
            onClick={(event) => handleLinkClick(event, '/')}
            className="inline-flex items-center gap-1.5 rounded-full border border-tobari-border bg-tobari-surface px-4 py-1.5 text-xs font-medium text-tobari-text-primary transition-colors hover:border-tobari-accent-plus"
          >
            <span aria-hidden="true">←</span>
            <span>トップへ戻る</span>
          </a>

          <button
            type="button"
            onClick={toggleTheme}
            className="shrink-0 cursor-pointer rounded-full border border-tobari-border bg-tobari-surface px-4 py-1.5 text-xs font-medium text-tobari-text-primary transition-colors hover:border-tobari-accent-plus"
          >
            {theme === 'dark' ? '昼の帳へ' : '夜の帳へ'}
          </button>
        </nav>

        <header className="space-y-2">
          <p className="text-xs tracking-[0.2em] text-tobari-text-secondary">
            {LEGAL_META.serviceName} · 制定・改定日：{LEGAL_META.effectiveDate}
          </p>
          <h1 className="font-serif text-2xl font-medium tracking-[0.06em] sm:text-3xl">
            {title}
          </h1>
          <p className="text-sm leading-relaxed text-tobari-text-secondary">{subtitle}</p>
        </header>

        <main className="rounded-2xl border border-tobari-border bg-tobari-surface p-6 text-sm leading-relaxed sm:p-8">
          <div className="space-y-6">{children}</div>
        </main>

        <footer className="border-t border-tobari-border pt-6">
          <p className="mb-3 text-xs text-tobari-text-secondary">関連規約・案内</p>
          <ul className="flex flex-wrap gap-2">
            {LEGAL_LINKS.map((item) => {
              const active = item.path === currentPath;
              return (
                <li key={item.path}>
                  <a
                    href={item.path}
                    onClick={(event) => handleLinkClick(event, item.path)}
                    aria-current={active ? 'page' : undefined}
                    className={`inline-block rounded-full border px-3.5 py-1.5 text-xs transition-colors ${
                      active
                        ? 'border-tobari-accent-plus bg-tobari-surface font-medium text-tobari-accent-plus'
                        : 'border-tobari-border bg-tobari-surface text-tobari-text-secondary hover:border-tobari-accent-plus hover:text-tobari-text-primary'
                    }`}
                  >
                    {item.label}
                  </a>
                </li>
              );
            })}
          </ul>
        </footer>
      </motion.div>
    </div>
  );
}
