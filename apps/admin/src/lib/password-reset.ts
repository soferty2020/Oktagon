/**
 * Восстановление пароля (#240, ADR-0024): проверка формы и тексты ошибок.
 *
 * Вынесено из server actions, чтобы проверять без Next.js (`node --test`).
 */

export const MIN_PASSWORD_LENGTH = 8;

/** Проверка нового пароля до запроса к API. `null` — всё в порядке. */
export function validateNewPassword(password: string, repeat: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Пароль должен быть не короче ${MIN_PASSWORD_LENGTH} символов`;
  }
  if (password.length > 128) {
    return 'Пароль должен быть не длиннее 128 символов';
  }
  if (password !== repeat) {
    return 'Пароли не совпадают';
  }
  return null;
}

/**
 * Понятный текст ошибки по коду API.
 *
 * Backend не различает неизвестную, истекшую и использованную ссылку
 * (`PASSWORD_RESET_INVALID`), поэтому и текст один, с понятным следующим шагом.
 */
export function describePasswordResetError(
  status: number,
  code?: string,
  message?: string,
): string {
  switch (code) {
    case 'PASSWORD_RESET_INVALID':
      return 'Ссылка недействительна: возможно, она устарела или уже использована. Запросите новую.';
    case 'RATE_LIMITED':
      return 'Слишком много попыток. Подождите минуту и попробуйте снова.';
    case 'VALIDATION_FAILED':
      return message ?? 'Проверьте введённые данные';
    default:
      return status >= 500
        ? 'Сервис недоступен. Попробуйте позже.'
        : (message ?? 'Не удалось выполнить запрос');
  }
}
