/**
 * Контракт спортсменов и связей аккаунтов (docs/07-domain-model.md,
 * docs/22-erd.md: Athlete, UserAthlete).
 *
 * Ключевой принцип (docs/00-project-overview.md): аккаунт не равен карточке
 * спортсмена, один аккаунт может быть связан с несколькими спортсменами.
 */

import type { AthleteStatus } from './domain';
import type { BeltGrade } from './belt-grades';

/** Карточка спортсмена для сотрудника: включает контактные данные. */
export interface AthleteView {
  id: string;
  firstName: string;
  lastName: string;
  middleName: string | null;
  /** Календарная дата без времени (YYYY-MM-DD). */
  birthDate: string | null;
  gender: string;
  status: AthleteStatus;
  /**
   * Название текущей группы (активное членство), `null` — не в группе.
   *
   * Нужна в реестре: одна строка списка не должна стоить отдельного запроса.
   */
  groupName: string | null;
  /**
   * Количество действующих привязок аккаунтов. `0` — привязки нет; непринятые
   * приглашения не считаются. Email и профили родителей сюда не попадают.
   */
  linkedAccountsCount: number;
  /**
   * Текущий пояс (K3). `null` — пояс не присвоен; это не «белый пояс», а
   * отсутствие данных.
   */
  /**
   * Ступень из каталога (ADR-0020): kyu-0…dan-10. Источник истины для пояса.
   * 
ull — миграция не смогла вывести ступень однозначно; требуется решение.
   */
  rank: string | null;
  /** Подпись ступени: «0 кю», «2 дан». */
  rankLabel: string | null;
  /** Белый пояс — значение по умолчанию: поле всегда заполнено. */
  beltGrade: BeltGrade;
  /** Дата присвоения пояса (YYYY-MM-DD); может отсутствовать у старых записей. */
  beltAwardedAt: string | null;
  /** Контакты: только при праве `athletes.contacts.view` (docs/15-security.md). */
  phone: string | null;
  email: string | null;
  /**
   * Фото спортсмена (ADR-0027): путь относительно базового URL API,
   * `null` — фото нет. Файл отдаётся только вошедшему пользователю.
   */
  photoUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Участие в соревновании: строка спортивной истории в карточке (#79). */
export interface AthleteSportsEntry {
  competitionId: string;
  competitionTitle: string;
  /** Дата начала турнира, ISO-8601. */
  startsAt: string;
  level: string;
  discipline: string;
  /** Категория на момент участия: снимок, а не текущее название справочника. */
  category: string;
  result: string;
  place: number | null;
  medal: string | null;
}

/** Детали карточки: заметки клуба и связанные аккаунты. */
export interface AthleteDetails extends AthleteView {
  notes: string | null;
  /**
   * Спортивная история: опубликованные турниры, где спортсмен участвовал.
   *
   * Нужна в карточке: тренер должен видеть достижения там же, где тренировки и
   * пояс, а не искать их в разделе «Соревнования». Неопубликованные турниры не
   * показываются — их результат ещё не подтверждён клубом.
   */
  sportsHistory: AthleteSportsEntry[];
  linkedAccounts: Array<{
    userId: string;
    email: string;
    relation: string;
    isPrimary: boolean;
  }>;
  /**
   * Текущая группа, тренер и филиал (#60).
   *
   * `null` — не назначен. Карточка показывает это как empty state, а не
   * придумывает значение: «не в группе» — нормальное состояние новичка.
   */
  group: { id: string; name: string } | null;
  trainer: { id: string; displayName: string } | null;
  hall: { id: string; name: string } | null;
  /** Основной зал спортсмена (#66): плоское поле для формы правки. */
  hallId: string | null;
}

export interface CreateAthleteInput {
  firstName: string;
  lastName: string;
  middleName?: string | null;
  birthDate?: string | null;
  gender?: string;
  phone?: string | null;
  email?: string | null;
  notes?: string | null;
}

export interface UpdateAthleteInput {
  firstName?: string;
  lastName?: string;
  middleName?: string | null;
  birthDate?: string | null;
  gender?: string;
  /**
   * Ступень из каталога (ADR-0020). Приоритет над `beltGrade`: пояс выводится из
   * неё, а не задаётся отдельно. Менять может только `athletes.edit`.
   */
  rank?: string;
  /**
   * Пояс (K3). Оставлен для совместимости: если ступень не задана, API принимает
   * пояс и выводит ступень только там, где это однозначно (белый → 0 кю).
   */
  beltGrade?: BeltGrade;
  /** Дата присвоения (YYYY-MM-DD); `null` очищает. */
  beltAwardedAt?: string | null;
  phone?: string | null;
  email?: string | null;
  notes?: string | null;
  /** Основной зал спортсмена (#66, #68); `null` очищает. */
  hallId?: string | null;
  status?: AthleteStatus;
}

/** Связь аккаунта со спортсменом (`POST /athletes/{id}/accounts`). */
export interface LinkAccountInput {
  userId: string;
  /** PARENT, GUARDIAN, SELF. */
  relation?: string;
  isPrimary?: boolean;
}

/**
 * Поля, которые не отдаются без `athletes.contacts.view`.
 *
 * Вынесено в контракт, чтобы фильтрация была одинаковой на backend и в тестах.
 */
export const CONTACT_FIELDS = ['phone', 'email'] as const;

/** Скрывает контакты, если у вызывающего нет соответствующего права. */
export function applyContactsVisibility<T extends { phone: string | null; email: string | null }>(
  athlete: T,
  canViewContacts: boolean,
): T {
  if (canViewContacts) {
    return athlete;
  }
  return { ...athlete, phone: null, email: null };
}

/**
 * Адрес фото спортсмена (ADR-0027) относительно базового URL API.
 *
 * Параметр `v` — имя файла: после замены фото адрес меняется, и клиент не
 * показывает старую картинку из кеша.
 */
export function athletePhotoUrl(athleteId: string, photoPath: string | null): string | null {
  if (!photoPath) {
    return null;
  }
  const file = photoPath.split('/').pop() ?? '';
  const version = file.replace(/\.[a-z]+$/i, '');
  return `/athletes/${athleteId}/photo?v=${version}`;
}

/**
 * Профиль ребёнка для родителя (`GET /me/athletes/:id`, ADR-0027).
 *
 * Только то, что нужно семье: заметок клуба, контактов и сумм здесь нет.
 * Аттестации, соревнования, посещаемость и статус оплаты приходят из своих
 * маршрутов: профиль их не дублирует.
 */
export interface MyAthleteProfile {
  id: string;
  firstName: string;
  lastName: string;
  middleName: string | null;
  /** YYYY-MM-DD. */
  birthDate: string | null;
  status: AthleteStatus;
  beltGrade: BeltGrade;
  rank: string | null;
  rankLabel: string | null;
  /** YYYY-MM-DD. */
  beltAwardedAt: string | null;
  photoUrl: string | null;
  group: { id: string; name: string } | null;
  hall: { id: string; name: string } | null;
  /** Тренеры группы, основной первым. `userId` — для личного чата. */
  trainers: Array<{ id: string; userId: string | null; displayName: string; isPrimary: boolean }>;
  /** Дата начала занятий в клубе: первое зачисление в группу (YYYY-MM-DD). */
  startedOn: string | null;
  /** Действующая заморозка; `null` — не заморожен. */
  activeFreeze: { startedOn: string; endedOn: string | null } | null;
}

/** Ответ на загрузку фото. */
export interface AthletePhotoView {
  photoUrl: string | null;
}
