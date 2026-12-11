'use client';

import Link from 'next/link';
import { useActionState } from 'react';

import { AuthError, authInputClass } from '@/components/auth-card';
import type { PasswordResetFormState } from '../forgot-password/actions';
import { resetPasswordAction } from './actions';

const initialState: PasswordResetFormState = {};

export function ResetPasswordForm({ token }: { token: string }) {
  const [state, formAction, pending] = useActionState(resetPasswordAction, initialState);

  if (state.done) {
    return (
      <div className="flex flex-col gap-4">
        <p role="status" className="rounded-md bg-surface-subtle px-3 py-2 text-sm text-ink">
          Пароль изменён. Войдите с новым паролем в приложении или в панели управления. На других
          устройствах потребуется войти заново.
        </p>
        <Link
          href="/login"
          className="rounded-md bg-accent-fill px-4 py-2 text-center text-sm font-medium text-white"
        >
          Перейти ко входу
        </Link>
      </div>
    );
  }

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <input type="hidden" name="token" value={token} />
      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium text-ink">Новый пароль</span>
        <input
          type="password"
          name="password"
          required
          minLength={8}
          maxLength={128}
          autoComplete="new-password"
          className={authInputClass}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium text-ink">Пароль ещё раз</span>
        <input
          type="password"
          name="passwordRepeat"
          required
          minLength={8}
          maxLength={128}
          autoComplete="new-password"
          className={authInputClass}
        />
      </label>

      {state.error ? (
        <>
          <AuthError>{state.error}</AuthError>
          <Link href="/forgot-password" className="text-sm text-muted underline hover:text-ink">
            Запросить новую ссылку
          </Link>
        </>
      ) : null}

      <button
        type="submit"
        disabled={pending}
        className="rounded-md bg-accent-fill px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
      >
        {pending ? 'Сохранение…' : 'Сохранить пароль'}
      </button>
    </form>
  );
}
