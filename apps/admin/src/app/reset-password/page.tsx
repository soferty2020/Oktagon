import Link from 'next/link';

import { AuthCard, AuthError } from '@/components/auth-card';
import { ResetPasswordForm } from './reset-password-form';

export const metadata = {
  title: 'Новый пароль — OCTAGON',
};

/**
 * Новый пароль по ссылке из письма (#240).
 *
 * Страница публичная и общая для всех ролей: родитель из мобильного приложения
 * тоже попадает сюда из письма, а после смены пароля входит в приложении.
 */
export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;

  return (
    <AuthCard title="Новый пароль" subtitle="Придумайте пароль не короче 8 символов.">
      {token ? (
        <ResetPasswordForm token={token} />
      ) : (
        <div className="flex flex-col gap-4">
          <AuthError>Ссылка неполная: откройте её из письма целиком или запросите новую.</AuthError>
          <Link href="/forgot-password" className="text-sm text-muted underline hover:text-ink">
            Запросить новую ссылку
          </Link>
        </div>
      )}
    </AuthCard>
  );
}
