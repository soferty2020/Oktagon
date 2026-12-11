import type { Metadata } from 'next';

import { ErrorReporter } from '@/components/error-reporter';
import { getThemePreference } from '@/lib/server/theme';
import { themeAttribute } from '@/lib/theme';

import './globals.css';

export const metadata: Metadata = {
  title: 'OCTAGON — панель управления',
  description: 'Web-админка клуба карате OCTAGON',
};

/**
 * Тема известна уже на сервере (cookie `octagon-theme`, ADR-0023): `data-theme`
 * приходит в HTML, и страница не мигает светлой темой перед тёмной. Без выбора
 * атрибута нет, и тема берётся из системы.
 */
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const theme = themeAttribute(await getThemePreference());

  return (
    <html lang="ru" data-theme={theme}>
      <body className="bg-canvas text-ink antialiased">
        {/* Необработанные ошибки браузера уходят в мониторинг (#252, ADR-0026). */}
        <ErrorReporter />
        {children}
      </body>
    </html>
  );
}
