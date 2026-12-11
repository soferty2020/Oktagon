/**
 * Фильтры расписания: какие группы предлагать и что делать со связкой
 * «зал → группа».
 *
 * Группа принадлежит залу (`group.hallId`). Если в фильтре выбран зал, список
 * групп сужается до групп этого зала: иначе можно выбрать «зал А, группа зала Б»,
 * и календарь окажется пустым без объяснения причины.
 */

export interface FilterGroup {
  id: string;
  name: string;
  hallId: string | null;
  hallName: string | null;
}

export interface FilterOption {
  id: string;
  name: string;
}

/**
 * Группы для селекта «Группа».
 *
 * Без выбранного зала показываются все группы, и у одноимённых групп (например,
 * «Младшая» в каждом зале) к названию добавляется зал: иначе их не отличить.
 */
export function groupsForHall(groups: readonly FilterGroup[], hallId?: string): FilterOption[] {
  const visible = hallId ? groups.filter((group) => group.hallId === hallId) : groups;

  const nameCount = new Map<string, number>();
  for (const group of visible) {
    nameCount.set(group.name, (nameCount.get(group.name) ?? 0) + 1);
  }

  return visible.map((group) => ({
    id: group.id,
    name:
      (nameCount.get(group.name) ?? 0) > 1 && group.hallName
        ? `${group.name} · ${group.hallName}`
        : group.name,
  }));
}

/**
 * Параметры адреса после смены зала.
 *
 * Выбранная группа сохраняется, только если она есть в новом зале: «зал Б,
 * группа зала А» дала бы пустой календарь.
 */
export function applyHallChange(
  params: URLSearchParams,
  hallId: string,
  groups: readonly FilterGroup[],
): URLSearchParams {
  const next = new URLSearchParams(params);
  if (hallId) {
    next.set('hallId', hallId);
  } else {
    next.delete('hallId');
  }

  const groupId = next.get('groupId');
  if (groupId && hallId) {
    const group = groups.find((item) => item.id === groupId);
    if (!group || group.hallId !== hallId) {
      next.delete('groupId');
    }
  }

  return next;
}
