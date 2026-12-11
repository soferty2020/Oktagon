'use client';

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';

import { applyHallChange, type FilterGroup, groupsForHall } from '@/lib/schedule/filters';

interface Option {
  id: string;
  name: string;
}

/**
 * Фильтры расписания: зал, тренер, группа (#75).
 *
 * Клиентский компонент ради одного: смена селекта сразу перестраивает календарь.
 * Без него пришлось бы добавлять кнопку «Показать», которой в макете нет.
 */
export function ScheduleFilters({
  halls,
  trainers,
  groups,
  value,
}: {
  halls: Option[];
  trainers: Option[];
  groups: FilterGroup[];
  value: { hallId?: string; trainerId?: string; groupId?: string };
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  // Выбран зал — в селекте только группы этого зала (одноимённые группы разных
  // залов подписаны залом).
  const groupOptions = groupsForHall(groups, value.hallId);

  const update = (key: 'hallId' | 'trainerId' | 'groupId', next: string) => {
    const current = new URLSearchParams(window.location.search);
    let params: URLSearchParams;
    if (key === 'hallId') {
      // Смена зала снимает группу, которой в новом зале нет.
      params = applyHallChange(current, next, groups);
    } else {
      params = current;
      if (next) {
        params.set(key, next);
      } else {
        params.delete(key);
      }
    }
    // Смена фильтра не должна оставлять пользователя в чужом месяце.
    params.delete('anchor');
    startTransition(() => router.push(`/schedule?${params.toString()}`));
  };

  return (
    <div className={`flex w-full flex-wrap items-end gap-3 sm:w-auto ${pending ? 'opacity-70' : ''}`}>
      <label className="flex w-full flex-col gap-1 text-xs font-medium text-muted sm:w-auto">
        Зал
        <select
          className="h-9 w-full rounded-md sm:w-auto sm:min-w-[150px] border border-line bg-surface px-2 text-sm text-ink"
          value={value.hallId ?? ''}
          onChange={(event) => update('hallId', event.target.value)}
        >
          <option value="">Все залы</option>
          {halls.map((hall) => (
            <option key={hall.id} value={hall.id}>
              {hall.name}
            </option>
          ))}
        </select>
      </label>

      <label className="flex w-full flex-col gap-1 text-xs font-medium text-muted sm:w-auto">
        Тренер
        <select
          className="h-9 w-full rounded-md sm:w-auto sm:min-w-[150px] border border-line bg-surface px-2 text-sm text-ink"
          value={value.trainerId ?? ''}
          onChange={(event) => update('trainerId', event.target.value)}
        >
          <option value="">Все тренеры</option>
          {trainers.map((trainer) => (
            <option key={trainer.id} value={trainer.id}>
              {trainer.name}
            </option>
          ))}
        </select>
      </label>

      <label className="flex w-full flex-col gap-1 text-xs font-medium text-muted sm:w-auto">
        Группа
        <select
          className="h-9 w-full rounded-md sm:w-auto sm:min-w-[150px] border border-line bg-surface px-2 text-sm text-ink"
          value={value.groupId ?? ''}
          onChange={(event) => update('groupId', event.target.value)}
        >
          <option value="">Все группы</option>
          {groupOptions.map((group) => (
            <option key={group.id} value={group.id}>
              {group.name}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
