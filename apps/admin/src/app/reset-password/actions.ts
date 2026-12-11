'use server';

import { apiBaseUrl } from '@/lib/api/client';
import { describePasswordResetError, validateNewPassword } from '@/lib/password-reset';
import type { PasswordResetFormState } from '../forgot-password/actions';

/** Новый пароль по ссылке из письма (#240). */
export async function resetPasswordAction(
  _prev: PasswordResetFormState,
  formData: FormData,
): Promise<PasswordResetFormState> {
  const token = String(formData.get('token') ?? '').trim();
  const password = String(formData.get('password') ?? '');
  const repeat = String(formData.get('passwordRepeat') ?? '');

  if (!token) {
    return { error: 'Ссылка неполная: откройте её из письма целиком или запросите новую.' };
  }
  const invalid = validateNewPassword(password, repeat);
  if (invalid) {
    return { error: invalid };
  }

  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl()}/auth/password/reset`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token, password }),
      cache: 'no-store',
    });
  } catch {
    return { error: 'Сервис недоступен. Попробуйте позже.' };
  }

  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as {
      code?: string;
      message?: string;
    } | null;
    return { error: describePasswordResetError(response.status, payload?.code, payload?.message) };
  }
  return { done: true };
}
