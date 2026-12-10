'use client';

import { useState } from 'react';

import { Icon, type IconName } from '@/components/icons';
import {
  THEME_COOKIE,
  THEME_COOKIE_MAX_AGE,
  type ThemePreference,
  themeAttribute,
} from '@/lib/theme';

const OPTIONS: readonly { value: ThemePreference; label: string; icon: IconName }[] = [
  { value: 'system', label: 'Как в системе', icon: 'monitor' },
  { value: 'light', label: 'Светлая тема', icon: 'sun' },
  { value: 'dark', label: 'Тёмная тема', icon: 'moon' },
];

/**
 * Переключатель темы в шапке (ADR-0023, #236).
 *
 * Тема меняется сразу, без перезагрузки: атрибут `data-theme` на `<html>` ставится
 * здесь же, а cookie нужна, чтобы сервер отрисовал следующую страницу уже в
 * выбранной теме.
 */
export function ThemeSwitcher({ initial }: { initial: ThemePreference }) {
  const [preference, setPreference] = useState<ThemePreference>(initial);

  function choose(next: ThemePreference) {
    setPreference(next);
    const attribute = themeAttribute(next);
    if (attribute) {
      document.documentElement.dataset.theme = attribute;
    } else {
      delete document.documentElement.dataset.theme;
    }
    // biome-ignore lint/suspicious/noDocumentCookie: настройка темы, не секрет; Cookie Store API есть не во всех браузерах.
    document.cookie = `${THEME_COOKIE}=${next}; path=/; max-age=${THEME_COOKIE_MAX_AGE}; samesite=lax`;
  }

  return (
    <fieldset className="flex items-center rounded-control border border-line p-0.5">
      <legend className="sr-only">Тема оформления</legend>
      {OPTIONS.map((option) => {
        const active = option.value === preference;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            aria-label={option.label}
            title={option.label}
            onClick={() => choose(option.value)}
            className={`flex h-8 w-8 items-center justify-center rounded-[8px] transition-colors ${
              active ? 'bg-chip text-ink' : 'text-muted hover:text-ink'
            }`}
          >
            <Icon name={option.icon} size={16} />
          </button>
        );
      })}
    </fieldset>
  );
}
