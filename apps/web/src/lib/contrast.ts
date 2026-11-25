export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface ThemePalette {
  bg: string;
  surface: string;
  surfaceSubtle: string;
  curtainHemBg: string;
  overlay: string;
  textPrimary: string;
  textSecondary: string;
  urgencyLow: string;
  urgencyMedium: string;
  urgencyHigh: string;
  accentPlus: string;
  btnPrimaryBg: string;
  btnPrimaryText: string;
  chipActiveBg: string;
  chipActiveText: string;
}

export const DARK_PALETTE: ThemePalette = {
  bg: '#111317',
  surface: '#1b1f26',
  surfaceSubtle: '#151920',
  curtainHemBg: '#151920',
  overlay: 'rgba(24, 30, 42, 0.86)',
  textPrimary: '#eae7e1',
  textSecondary: '#9499a3',
  urgencyLow: '#7ea1b2',
  urgencyMedium: '#c8a878',
  urgencyHigh: '#d48484',
  accentPlus: '#c8a878',
  btnPrimaryBg: '#c8a878',
  btnPrimaryText: '#111317',
  chipActiveBg: '#252b36',
  chipActiveText: '#eae7e1',
};

export const LIGHT_PALETTE: ThemePalette = {
  bg: '#f6f3ec',
  surface: '#ffffff',
  surfaceSubtle: '#f0ece2',
  curtainHemBg: '#f0ece2',
  overlay: 'rgba(246, 243, 236, 0.88)',
  textPrimary: '#1f2329',
  textSecondary: '#5a606b',
  urgencyLow: '#365b6d',
  urgencyMedium: '#856229',
  urgencyHigh: '#9e3f3f',
  accentPlus: '#856229',
  btnPrimaryBg: '#1f2329',
  btnPrimaryText: '#f6f3ec',
  chipActiveBg: '#e9e3d5',
  chipActiveText: '#1f2329',
};

export interface ContrastCheckPair {
  label: string;
  fg: string;
  bg: string;
  minimumRatio: number;
}

export function parseHexColor(hex: string): RgbColor {
  const normalized = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-f]{6}$/i.test(normalized)) {
    throw new Error(`Invalid hex color: ${hex}`);
  }
  return {
    r: Number.parseInt(normalized.slice(0, 2), 16),
    g: Number.parseInt(normalized.slice(2, 4), 16),
    b: Number.parseInt(normalized.slice(4, 6), 16),
  };
}

export function blendRgbaOverHex(rgba: string, bgHex: string): string {
  const match = rgba
    .trim()
    .match(/^rgba\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(0|1|0?\.\d+)\s*\)$/i);
  if (!match) {
    throw new Error(`Invalid rgba color: ${rgba}`);
  }

  const fgR = Number.parseInt(match[1], 10);
  const fgG = Number.parseInt(match[2], 10);
  const fgB = Number.parseInt(match[3], 10);
  const alpha = Number.parseFloat(match[4]);
  const bg = parseHexColor(bgHex);

  const r = Math.round(fgR * alpha + bg.r * (1 - alpha));
  const g = Math.round(fgG * alpha + bg.g * (1 - alpha));
  const b = Math.round(fgB * alpha + bg.b * (1 - alpha));

  return `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

function linearizeChannel(channel255: number): number {
  const srgb = channel255 / 255;
  return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex: string): number {
  const { r, g, b } = parseHexColor(hex);
  return (
    0.2126 * linearizeChannel(r) +
    0.7152 * linearizeChannel(g) +
    0.0722 * linearizeChannel(b)
  );
}

export function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export const WCAG_AA_PAIRS: readonly ContrastCheckPair[] = [
  // Dark mode (夜の帳)
  { label: 'dark: textPrimary on bg', fg: DARK_PALETTE.textPrimary, bg: DARK_PALETTE.bg, minimumRatio: 4.5 },
  { label: 'dark: textPrimary on surface', fg: DARK_PALETTE.textPrimary, bg: DARK_PALETTE.surface, minimumRatio: 4.5 },
  { label: 'dark: textPrimary on surfaceSubtle', fg: DARK_PALETTE.textPrimary, bg: DARK_PALETTE.surfaceSubtle, minimumRatio: 4.5 },
  { label: 'dark: textSecondary on bg', fg: DARK_PALETTE.textSecondary, bg: DARK_PALETTE.bg, minimumRatio: 4.5 },
  { label: 'dark: textSecondary on surface', fg: DARK_PALETTE.textSecondary, bg: DARK_PALETTE.surface, minimumRatio: 4.5 },
  { label: 'dark: textSecondary on surfaceSubtle', fg: DARK_PALETTE.textSecondary, bg: DARK_PALETTE.surfaceSubtle, minimumRatio: 4.5 },
  { label: 'dark: urgencyLow on surface', fg: DARK_PALETTE.urgencyLow, bg: DARK_PALETTE.surface, minimumRatio: 4.5 },
  { label: 'dark: urgencyMedium on surface', fg: DARK_PALETTE.urgencyMedium, bg: DARK_PALETTE.surface, minimumRatio: 4.5 },
  { label: 'dark: urgencyHigh on surface', fg: DARK_PALETTE.urgencyHigh, bg: DARK_PALETTE.surface, minimumRatio: 4.5 },
  { label: 'dark: urgencyHigh on bg', fg: DARK_PALETTE.urgencyHigh, bg: DARK_PALETTE.bg, minimumRatio: 4.5 },
  { label: 'dark: accentPlus on surface', fg: DARK_PALETTE.accentPlus, bg: DARK_PALETTE.surface, minimumRatio: 4.5 },
  { label: 'dark: btnPrimaryText on btnPrimaryBg', fg: DARK_PALETTE.btnPrimaryText, bg: DARK_PALETTE.btnPrimaryBg, minimumRatio: 4.5 },
  { label: 'dark: chipActiveText on chipActiveBg', fg: DARK_PALETTE.chipActiveText, bg: DARK_PALETTE.chipActiveBg, minimumRatio: 4.5 },
  {
    label: 'dark: textPrimary on blended overlay(bg)',
    fg: DARK_PALETTE.textPrimary,
    bg: blendRgbaOverHex(DARK_PALETTE.overlay, DARK_PALETTE.bg),
    minimumRatio: 4.5,
  },
  {
    label: 'dark: textSecondary on blended overlay(surface)',
    fg: DARK_PALETTE.textSecondary,
    bg: blendRgbaOverHex(DARK_PALETTE.overlay, DARK_PALETTE.surface),
    minimumRatio: 4.5,
  },
  { label: 'dark: textPrimary on curtainHemBg', fg: DARK_PALETTE.textPrimary, bg: DARK_PALETTE.curtainHemBg, minimumRatio: 4.5 },
  { label: 'dark: textSecondary on curtainHemBg', fg: DARK_PALETTE.textSecondary, bg: DARK_PALETTE.curtainHemBg, minimumRatio: 4.5 },
  { label: 'dark: accentPlus on curtainHemBg', fg: DARK_PALETTE.accentPlus, bg: DARK_PALETTE.curtainHemBg, minimumRatio: 4.5 },

  // Light mode (昼の帳)
  { label: 'light: textPrimary on bg', fg: LIGHT_PALETTE.textPrimary, bg: LIGHT_PALETTE.bg, minimumRatio: 4.5 },
  { label: 'light: textPrimary on surface', fg: LIGHT_PALETTE.textPrimary, bg: LIGHT_PALETTE.surface, minimumRatio: 4.5 },
  { label: 'light: textPrimary on surfaceSubtle', fg: LIGHT_PALETTE.textPrimary, bg: LIGHT_PALETTE.surfaceSubtle, minimumRatio: 4.5 },
  { label: 'light: textSecondary on bg', fg: LIGHT_PALETTE.textSecondary, bg: LIGHT_PALETTE.bg, minimumRatio: 4.5 },
  { label: 'light: textSecondary on surface', fg: LIGHT_PALETTE.textSecondary, bg: LIGHT_PALETTE.surface, minimumRatio: 4.5 },
  { label: 'light: textSecondary on surfaceSubtle', fg: LIGHT_PALETTE.textSecondary, bg: LIGHT_PALETTE.surfaceSubtle, minimumRatio: 4.5 },
  { label: 'light: urgencyLow on bg', fg: LIGHT_PALETTE.urgencyLow, bg: LIGHT_PALETTE.bg, minimumRatio: 4.5 },
  { label: 'light: urgencyLow on surface', fg: LIGHT_PALETTE.urgencyLow, bg: LIGHT_PALETTE.surface, minimumRatio: 4.5 },
  { label: 'light: urgencyMedium on bg', fg: LIGHT_PALETTE.urgencyMedium, bg: LIGHT_PALETTE.bg, minimumRatio: 4.5 },
  { label: 'light: urgencyMedium on surfaceSubtle', fg: LIGHT_PALETTE.urgencyMedium, bg: LIGHT_PALETTE.surfaceSubtle, minimumRatio: 4.5 },
  { label: 'light: urgencyHigh on bg', fg: LIGHT_PALETTE.urgencyHigh, bg: LIGHT_PALETTE.bg, minimumRatio: 4.5 },
  { label: 'light: urgencyHigh on surface', fg: LIGHT_PALETTE.urgencyHigh, bg: LIGHT_PALETTE.surface, minimumRatio: 4.5 },
  { label: 'light: btnPrimaryText on btnPrimaryBg', fg: LIGHT_PALETTE.btnPrimaryText, bg: LIGHT_PALETTE.btnPrimaryBg, minimumRatio: 4.5 },
  { label: 'light: chipActiveText on chipActiveBg', fg: LIGHT_PALETTE.chipActiveText, bg: LIGHT_PALETTE.chipActiveBg, minimumRatio: 4.5 },
  {
    label: 'light: textPrimary on blended overlay(bg)',
    fg: LIGHT_PALETTE.textPrimary,
    bg: blendRgbaOverHex(LIGHT_PALETTE.overlay, LIGHT_PALETTE.bg),
    minimumRatio: 4.5,
  },
  {
    label: 'light: textSecondary on blended overlay(surface)',
    fg: LIGHT_PALETTE.textSecondary,
    bg: blendRgbaOverHex(LIGHT_PALETTE.overlay, LIGHT_PALETTE.surface),
    minimumRatio: 4.5,
  },
  { label: 'light: textPrimary on curtainHemBg', fg: LIGHT_PALETTE.textPrimary, bg: LIGHT_PALETTE.curtainHemBg, minimumRatio: 4.5 },
  { label: 'light: textSecondary on curtainHemBg', fg: LIGHT_PALETTE.textSecondary, bg: LIGHT_PALETTE.curtainHemBg, minimumRatio: 4.5 },
  { label: 'light: accentPlus on curtainHemBg', fg: LIGHT_PALETTE.accentPlus, bg: LIGHT_PALETTE.curtainHemBg, minimumRatio: 4.5 },
];
