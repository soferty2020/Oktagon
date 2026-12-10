import { cookies } from 'next/headers';

import { parseThemePreference, THEME_COOKIE, type ThemePreference } from '@/lib/theme';

/** Выбранная пользователем тема из cookie (ADR-0023). */
export async function getThemePreference(): Promise<ThemePreference> {
  const store = await cookies();
  return parseThemePreference(store.get(THEME_COOKIE)?.value);
}
