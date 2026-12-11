'use server';

import { revalidatePath } from 'next/cache';

import { apiFetch } from '@/lib/api/client';
import { getCurrentUser, readTokens } from '@/lib/server/session';

export interface ErrorStatusState {
  error?: string;
  success?: string;
}

const LABELS: Record<string, string> = {
  OPEN: 'Ошибка снова открыта',
  RESOLVED: 'Отмечено как решённое',
  IGNORED: 'Ошибка игнорируется',
};

/** Смена статуса группы ошибок (#252). Доступ проверяет backend по роли. */
export async function updateErrorStatusAction(
  id: string,
  status: string,
): Promise<ErrorStatusState> {
  const user = await getCurrentUser();
  const { accessToken } = await readTokens();
  if (!user || !accessToken) {
    return { error: 'Сессия истекла, войдите заново' };
  }

  const result = await apiFetch(`/errors/${id}`, {
    accessToken,
    method: 'PATCH',
    body: { status },
  });
  if (!result.ok) {
    return { error: result.error.message };
  }

  revalidatePath('/errors');
  revalidatePath(`/errors/${id}`);
  return { success: LABELS[status] ?? 'Статус обновлён' };
}
