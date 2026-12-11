'use client';

import Link from 'next/link';
import { useActionState } from 'react';

import { AuthError, authInputClass } from '@/components/auth-card';
import { type PasswordResetFormState, requestPasswordResetAction } from './actions';

const initialState: PasswordResetFormState = {};

export function ForgotPasswordForm() {
  const [state, formAction, pending] = useActionState(requestPasswordResetAction, initialState);

  if (state.done) {
    // Текст не подтверждает, что аккаунт существует: API отвечает одинаково.
    return (
      <div className="flex flex-col gap-4">
        <p role="status" className="rounded-md bg-surface-subtle px-3 py-2 text-sm text-ink">
          Если этот адрес зарегистрирован, мы отправили на него письмо со ссылкой. Ссылка действует
          1 час. Проверьте папку «Спам», если письма нет.
        </p>
        <Link href="/login" className="text-sm text-muted underline hover:text-ink">
          Вернуться ко входу
        </Link>
      </div>
    );
  }

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium text-ink">Электронная почта</span>
        <input
          type="email"
          name="email"
          required
          autoComplete="username"
          className={authInputClass}
        />
      </label>

      {state.error ? <AuthError>{state.error}</AuthError> : null}

      <button
        type="submit"
        disabled={pending}
        className="rounded-md bg-accent-fill px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
      >
        {pending ? 'Отправка…' : 'Получить ссылку'}
      </button>
      <Link href="/login" className="text-center text-sm text-muted underline hover:text-ink">
        Вспомнили пароль? Войти
      </Link>
    </form>
  );
}
