import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import {
  contrastRatio,
  DARK_PALETTE,
  LIGHT_PALETTE,
  WCAG_AA_PAIRS,
} from '../src/lib/contrast.ts';

const TOKENS_CSS_PATH = path.resolve(import.meta.dirname, '../src/styles/tokens.css');

function parseThemeBlock(css: string, selectorPrefix: string): Record<string, string> {
  const escaped = selectorPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const blockRegex = new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\}`);
  const match = css.match(blockRegex);
  assert.ok(match, `Missing CSS block for ${selectorPrefix}`);

  const vars: Record<string, string> = {};
  const varRegex = /(--[a-z0-9-]+)\s*:\s*([^;]+);/gi;
  for (const item of match[1].matchAll(varRegex)) {
    vars[item[1]] = item[2].trim().toLowerCase();
  }
  return vars;
}

test('tokens.css color tokens stay synchronized with DARK_PALETTE and LIGHT_PALETTE', async () => {
  const css = await fs.readFile(TOKENS_CSS_PATH, 'utf8');
  const darkVars = parseThemeBlock(css, ":root,\n[data-theme='dark']");
  const lightVars = parseThemeBlock(css, "[data-theme='light']");

  assert.equal(darkVars['--tobari-bg'], DARK_PALETTE.bg.toLowerCase());
  assert.equal(darkVars['--tobari-surface'], DARK_PALETTE.surface.toLowerCase());
  assert.equal(darkVars['--tobari-surface-subtle'], DARK_PALETTE.surfaceSubtle.toLowerCase());
  assert.equal(darkVars['--tobari-overlay'], DARK_PALETTE.overlay.toLowerCase());
  assert.equal(darkVars['--tobari-text-primary'], DARK_PALETTE.textPrimary.toLowerCase());
  assert.equal(darkVars['--tobari-text-secondary'], DARK_PALETTE.textSecondary.toLowerCase());
  assert.equal(darkVars['--tobari-urgency-low'], DARK_PALETTE.urgencyLow.toLowerCase());
  assert.equal(darkVars['--tobari-urgency-medium'], DARK_PALETTE.urgencyMedium.toLowerCase());
  assert.equal(darkVars['--tobari-urgency-high'], DARK_PALETTE.urgencyHigh.toLowerCase());
  assert.equal(darkVars['--tobari-accent-plus'], DARK_PALETTE.accentPlus.toLowerCase());
  assert.equal(darkVars['--tobari-btn-primary-bg'], DARK_PALETTE.btnPrimaryBg.toLowerCase());
  assert.equal(darkVars['--tobari-btn-primary-text'], DARK_PALETTE.btnPrimaryText.toLowerCase());
  assert.equal(darkVars['--tobari-chip-active-bg'], DARK_PALETTE.chipActiveBg.toLowerCase());
  assert.equal(darkVars['--tobari-chip-active-text'], DARK_PALETTE.chipActiveText.toLowerCase());
  assert.equal(darkVars['--tobari-curtain-hem-bg'], DARK_PALETTE.curtainHemBg.toLowerCase());

  assert.equal(lightVars['--tobari-bg'], LIGHT_PALETTE.bg.toLowerCase());
  assert.equal(lightVars['--tobari-surface'], LIGHT_PALETTE.surface.toLowerCase());
  assert.equal(lightVars['--tobari-surface-subtle'], LIGHT_PALETTE.surfaceSubtle.toLowerCase());
  assert.equal(lightVars['--tobari-overlay'], LIGHT_PALETTE.overlay.toLowerCase());
  assert.equal(lightVars['--tobari-text-primary'], LIGHT_PALETTE.textPrimary.toLowerCase());
  assert.equal(lightVars['--tobari-text-secondary'], LIGHT_PALETTE.textSecondary.toLowerCase());
  assert.equal(lightVars['--tobari-urgency-low'], LIGHT_PALETTE.urgencyLow.toLowerCase());
  assert.equal(lightVars['--tobari-urgency-medium'], LIGHT_PALETTE.urgencyMedium.toLowerCase());
  assert.equal(lightVars['--tobari-urgency-high'], LIGHT_PALETTE.urgencyHigh.toLowerCase());
  assert.equal(lightVars['--tobari-accent-plus'], LIGHT_PALETTE.accentPlus.toLowerCase());
  assert.equal(lightVars['--tobari-btn-primary-bg'], LIGHT_PALETTE.btnPrimaryBg.toLowerCase());
  assert.equal(lightVars['--tobari-btn-primary-text'], LIGHT_PALETTE.btnPrimaryText.toLowerCase());
  assert.equal(lightVars['--tobari-chip-active-bg'], LIGHT_PALETTE.chipActiveBg.toLowerCase());
  assert.equal(lightVars['--tobari-chip-active-text'], LIGHT_PALETTE.chipActiveText.toLowerCase());
  assert.equal(lightVars['--tobari-curtain-hem-bg'], LIGHT_PALETTE.curtainHemBg.toLowerCase());
});

test('all dark and light mode foreground/background pairs meet WCAG AA (>= 4.5:1)', () => {
  for (const pair of WCAG_AA_PAIRS) {
    const ratio = contrastRatio(pair.fg, pair.bg);
    assert.ok(
      ratio >= pair.minimumRatio,
      `${pair.label} failed WCAG AA: ${ratio.toFixed(2)} < ${pair.minimumRatio} (${pair.fg} on ${pair.bg})`,
    );
  }
});
