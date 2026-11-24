import { create } from 'zustand';

export type TobariTheme = 'dark' | 'light';

const THEME_STORAGE_KEY = 'tobari:theme';
const THEME_COLORS: Record<TobariTheme, string> = {
  dark: '#111317',
  light: '#F6F3EC',
};

function readInitialTheme(): TobariTheme {
  if (typeof window === 'undefined') {
    return 'dark';
  }
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return stored === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function applyThemeToDocument(theme: TobariTheme): void {
  if (typeof document === 'undefined') {
    return;
  }
  document.documentElement.dataset.theme = theme;
  const themeColorMeta = document.querySelector('meta[name="theme-color"]');
  if (themeColorMeta) {
    themeColorMeta.setAttribute('content', THEME_COLORS[theme]);
  }
}

function persistTheme(theme: TobariTheme): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore storage errors in private browsing or restricted WebViews
  }
}

interface ThemeState {
  theme: TobariTheme;
  setTheme: (theme: TobariTheme) => void;
  toggleTheme: () => void;
}

export const useThemeStore = create<ThemeState>((set, get) => ({
  theme: readInitialTheme(),
  setTheme: (theme) => {
    applyThemeToDocument(theme);
    persistTheme(theme);
    set({ theme });
  },
  toggleTheme: () => {
    const nextTheme: TobariTheme = get().theme === 'dark' ? 'light' : 'dark';
    applyThemeToDocument(nextTheme);
    persistTheme(nextTheme);
    set({ theme: nextTheme });
  },
}));
