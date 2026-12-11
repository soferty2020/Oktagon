'use server';

import { apiBaseUrl } from '@/lib/api/client';
import { describePasswordResetError } from '@/lib/password-reset';

export interface PasswordResetFormState {
  error?: string;
  done?: boolean;
}

async function postAuth(path: string, body: unknown): Promise<PasswordResetFormState> {
  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl()}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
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

/**
 * Запрос ссылки сброса (#240). Ответ API одинаков для любого адреса, поэтому и
 * экран после отправки говорит «если адрес зарегистрирован».
 */
export async function requestPasswordResetAction(
  _prev: PasswordResetFormState,
  formData: FormData,
): Promise<PasswordResetFormState> {
  const email = String(formData.get('email') ?? '').trim();
  if (!email) {
    return { error: 'Укажите email' };
  }
  return postAuth('/auth/password/forgot', { email });
}
