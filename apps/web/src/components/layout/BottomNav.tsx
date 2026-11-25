import { useAppStore, type TobariTab } from '../../stores/appStore';
import { useCurtainStore } from '../../stores/curtainStore';

interface BottomNavProps {
  onSelectTab: (tab: TobariTab) => void;
}

interface NavTabItem {
  id: TobariTab;
  label: string;
  sublabel: string;
}

const TABS: readonly NavTabItem[] = [
  { id: 'filter', label: '濾過', sublabel: '要約・返信案' },
  { id: 'curtain', label: '帳', sublabel: '静養・お暇' },
  { id: 'musubi', label: '結び', sublabel: '共有・設定' },
];

function TabIcon({ tab }: { tab: TobariTab }) {
  switch (tab) {
    case 'filter':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="h-5 w-5">
          <path
            d="M4.5 6.5h15l-5.6 6.4v4.6l-3.8 1.8v-6.4L4.5 6.5Z"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'curtain':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="h-5 w-5">
          <path
            d="M4 5.5h16M6 5.5v13m6-13v11m6-11v13M4.5 18.5h15"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'musubi':
      return (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="h-5 w-5">
          <circle cx="9.2" cy="12" r="4.5" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="14.8" cy="12" r="4.5" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      );
  }
}

export function BottomNav({ onSelectTab }: BottomNavProps) {
  const activeTab = useAppStore((state) => state.activeTab);
  const curtainState = useCurtainStore((state) => state.curtainState);

  return (
    <nav
      aria-label="メインナビゲーション"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-tobari-border bg-tobari-surface/94 backdrop-blur-md pb-[max(0.5rem,env(safe-area-inset-bottom))]"
    >
      <div className="mx-auto grid max-w-xl grid-cols-3 px-4 pt-1.5">
        {TABS.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectTab(tab.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative flex cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl py-2 text-xs transition-colors ${
                isActive
                  ? 'font-medium text-tobari-text-primary'
                  : 'text-tobari-text-secondary hover:text-tobari-text-primary'
              }`}
            >
              <span className="relative">
                <TabIcon tab={tab.id} />
                {tab.id === 'curtain' && curtainState === 'lowered' && (
                  <span
                    aria-hidden="true"
                    className="absolute -top-0.5 -right-1.5 h-1.5 w-1.5 rounded-full bg-tobari-accent-plus"
                  />
                )}
              </span>
              <span className="text-xs tracking-[0.08em]">{tab.label}</span>
              <span className="text-[10px] leading-none text-tobari-text-secondary">
                {tab.sublabel}
              </span>
              {isActive && (
                <span
                  aria-hidden="true"
                  className="mt-0.5 h-0.5 w-6 rounded-full bg-tobari-accent-plus"
                />
              )}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
