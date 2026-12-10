/**
 * Выбор темы админки (ADR-0023, #236).
 *
 * `system` — как в операционной системе (по умолчанию), `light` и `dark` —
 * явный выбор пользователя. Выбор хранится в cookie, а не в localStorage: сервер
 * читает его при отрисовке и сразу ставит `data-theme` на `<html>`, поэтому
 * страница не мигает светлой темой перед тёмной.
 */
export const THEME_COOKIE = 'octagon-theme';

export const THEME_PREFERENCES = ['system', 'light', 'dark'] as const;

export type ThemePreference = (typeof THEME_PREFERENCES)[number];

/** Год: выбор темы — настройка устройства, а не сессии. */
export const THEME_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/** Значение cookie → выбор темы. Всё незнакомое считается «как в системе». */
export function parseThemePreference(value: string | null | undefined): ThemePreference {
  return value === 'light' || value === 'dark' ? value : 'system';
}

/**
 * Атрибут `data-theme` для `<html>`. Для `system` атрибута нет: тогда действует
 * `color-scheme: light dark`, и браузер берёт тему из системы.
 */
export function themeAttribute(preference: ThemePreference): 'light' | 'dark' | undefined {
  return preference === 'system' ? undefined : preference;
}
