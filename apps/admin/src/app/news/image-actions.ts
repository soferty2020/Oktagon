'use server';

import { revalidatePath } from 'next/cache';

import { apiBaseUrl } from '@/lib/api/client';
import { pickNewsImageFiles } from '@/lib/news-image-files';
import { uploadNewsImageFile } from '@/lib/server/news-images';
import { getCurrentUser, readTokens } from '@/lib/server/session';

export interface NewsImageState {
  error?: string;
  success?: string;
}

/** Загружает фотографию новости (#70): multipart, до 5 МБ, не больше трёх. */
export async function uploadNewsImageAction(
  _prev: NewsImageState,
  formData: FormData,
): Promise<NewsImageState> {
  const postId = String(formData.get('postId') ?? '');

  if (!postId) {
    return { error: 'Не указана новость' };
  }

  const picked = pickNewsImageFiles(formData.getAll('file'));
  if (!picked.ok) {
    return { error: picked.error };
  }
  const file = picked.files[0];
  if (!file) {
    return { error: 'Выберите файл' };
  }

  const user = await getCurrentUser();
  if (!user) {
    return { error: 'Сессия истекла, войдите заново' };
  }

  const { accessToken } = await readTokens();
  if (!accessToken) {
    return { error: 'Сессия истекла, войдите заново' };
  }

  const error = await uploadNewsImageFile(postId, file, accessToken);
  if (error) {
    return { error };
  }

  revalidatePath(`/news/${postId}`);
  return { success: 'Фотография добавлена' };
}

/** Удаляет фотографию новости и её файл. */
export async function deleteNewsImageAction(formData: FormData): Promise<void> {
  const postId = String(formData.get('postId') ?? '');
  const imageId = String(formData.get('imageId') ?? '');

  if (!postId || !imageId) {
    return;
  }

  const { accessToken } = await readTokens();
  if (!accessToken) {
    return;
  }

  await fetch(`${apiBaseUrl()}/news/${postId}/images/${imageId}`, {
    method: 'DELETE',
    headers: { authorization: `Bearer ${accessToken}` },
  });

  revalidatePath(`/news/${postId}`);
}
