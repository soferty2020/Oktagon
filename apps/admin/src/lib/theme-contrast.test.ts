import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

/**
 * Контраст пар текст/фон в обеих темах (ADR-0023, #236).
 *
 * Токены читаются прямо из `globals.css`: тест проверяет то, что увидит
 * браузер, а не копию значений. Порог — WCAG AA для обычного текста, 4.5:1.
 */
const css = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8');

type Theme = 'light' | 'dark';

function token(name: string, theme: Theme): string {
  const match = css.match(new RegExp(`--color-${name}:\\s*([^;]+);`));
  assert.ok(match, `токен --color-${name} не найден`);
  const value = match[1].trim();
  const pair = value.match(/^light-dark\((#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\)$/i);
  if (pair) {
    return theme === 'light' ? pair[1] : pair[2];
  }
  assert.match(value, /^#[0-9a-f]{6}$/i, `--color-${name}: ожидался hex или light-dark(hex, hex)`);
  return value;
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((start) => {
    const value = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(foreground: string, background: string): number {
  const [light, dark] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

const WHITE = '#ffffff';

/** Текст → фоны, на которых он встречается в админке. */
const PAIRS: readonly [string, readonly string[]][] = [
  ['ink', ['surface', 'canvas', 'surface-subtle', 'chip', 'accent-soft']],
  ['ink-soft', ['surface', 'canvas']],
  ['muted', ['surface', 'canvas', 'surface-subtle', 'chip']],
  // На accent-warm только крупные инициалы аватара (24 px, жирный): для них AA — 3:1.
  ['accent-text', ['surface', 'canvas', 'accent-soft']],
  ['success-text', ['surface', 'canvas']],
  ['danger-text', ['surface', 'canvas', 'danger-soft']],
  ['danger-deep', ['danger-soft', 'surface']],
  ['warm-muted', ['warm', 'surface']],
];

for (const theme of ['light', 'dark'] as const) {
  for (const [text, backgrounds] of PAIRS) {
    for (const background of backgrounds) {
      test(`${theme}: ${text} на ${background} — не ниже 4.5:1`, () => {
        const ratio = contrast(token(text, theme), token(background, theme));
        assert.ok(ratio >= 4.5, `${ratio.toFixed(2)}:1`);
      });
    }
  }

  test(`${theme}: белый текст на заливке accent-fill — не ниже 4.5:1`, () => {
    const ratio = contrast(WHITE, token('accent-fill', theme));
    assert.ok(ratio >= 4.5, `${ratio.toFixed(2)}:1`);
  });

  test(`${theme}: белый текст сайдбара на nav — не ниже 4.5:1`, () => {
    // Неактивные пункты меню — белый с прозрачностью 70 %.
    const ratio = contrast('#b6b6b7', token('nav', theme));
    assert.ok(ratio >= 4.5, `${ratio.toFixed(2)}:1`);
  });
}
