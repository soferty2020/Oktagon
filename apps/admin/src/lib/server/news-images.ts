import { apiBaseUrl } from '@/lib/api/client';

/**
 * Отправляет одну фотографию новости в API (#70).
 *
 * Отдельный fetch, а не apiFetch: тот отправляет JSON, а здесь multipart.
 * Возвращает текст ошибки или `null`, если файл принят.
 */
export async function uploadNewsImageFile(
  postId: string,
  file: File,
  accessToken: string,
): Promise<string | null> {
  const body = new FormData();
  body.append('file', file);

  const response = await fetch(`${apiBaseUrl()}/news/${postId}/images`, {
    method: 'POST',
    headers: { authorization: `Bearer ${accessToken}` },
    body,
  });

  if (response.ok) {
    return null;
  }

  const payload = (await response.json().catch(() => null)) as { message?: string } | null;
  return payload?.message ?? 'Не удалось загрузить фотографию';
}
