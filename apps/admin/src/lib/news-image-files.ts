/**
 * Проверка фотографий новости до отправки в API (#70).
 *
 * Те же пределы, что держит backend (`NewsImagesService`): не больше трёх,
 * до 5 МБ, JPEG/PNG/WebP. Повторяем их здесь, чтобы ошибка была понятной
 * сразу, а не после того, как новость уже создана без части фото.
 */
export const NEWS_IMAGE_LIMIT = 3;
export const NEWS_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const NEWS_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export type NewsImageFilesResult = { ok: true; files: File[] } | { ok: false; error: string };

/**
 * Достаёт выбранные файлы из поля формы. Пустое поле браузер присылает как
 * один файл нулевого размера без имени — это «фото не выбраны», а не ошибка.
 */
export function pickNewsImageFiles(
  entries: FormDataEntryValue[],
  alreadyAttached = 0,
): NewsImageFilesResult {
  const files = entries.filter(
    (entry): entry is File => typeof entry !== 'string' && entry.size > 0,
  );

  if (files.length + alreadyAttached > NEWS_IMAGE_LIMIT) {
    return { ok: false, error: `Не больше ${NEWS_IMAGE_LIMIT} фотографий к одной новости` };
  }

  for (const file of files) {
    if (file.size > NEWS_IMAGE_MAX_BYTES) {
      return { ok: false, error: `Файл «${file.name}» больше 5 МБ` };
    }
    if (!(NEWS_IMAGE_TYPES as readonly string[]).includes(file.type)) {
      return { ok: false, error: `Файл «${file.name}»: нужен JPEG, PNG или WebP` };
    }
  }

  return { ok: true, files };
}
