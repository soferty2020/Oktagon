'use client';

import { fieldClass } from '@/components/ui';

import { useActionState } from 'react';

import {
  addSlotAction,
  cancelSessionAction,
  createSessionAction,
  createTemplateAction,
  generateSessionsAction,
  moveSessionAction,
  type ScheduleFormState,
  updateSlotAction,
} from '@/app/schedule/actions';

const initialState: ScheduleFormState = {};

const inputClass = fieldClass;
const labelClass = 'flex flex-col gap-1 text-xs font-medium text-muted';
const buttonClass =
  'rounded-md bg-accent-fill px-4 py-2 text-sm font-medium text-white disabled:opacity-60';

const WEEKDAYS = [
  { value: 'MONDAY', label: 'Понедельник' },
  { value: 'TUESDAY', label: 'Вторник' },
  { value: 'WEDNESDAY', label: 'Среда' },
  { value: 'THURSDAY', label: 'Четверг' },
  { value: 'FRIDAY', label: 'Пятница' },
  { value: 'SATURDAY', label: 'Суббота' },
  { value: 'SUNDAY', label: 'Воскресенье' },
] as const;

function StateMessages({ state }: { state: ScheduleFormState }) {
  return (
    <>
      {state.error ? (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-xs text-red-700">
          {state.error}
        </p>
      ) : null}
      {state.success ? (
        <p role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-xs text-emerald-700">
          {state.success}
        </p>
      ) : null}
    </>
  );
}

/**
 * Создание шаблона расписания на квартал.
 *
 * Панель, а не колонка справа: по макету это действие стоит рядом с KPI
 * (docs/28-admin-screens.md), и поля выстраиваются в строку.
 */
export function CreateTemplateForm({
  groups,
  defaultYear,
  defaultQuarter,
  inPanel = false,
}: {
  groups: { id: string; name: string; hallName: string | null }[];
  defaultYear: number;
  defaultQuarter: number;
  /** Внутри панели рамку даёт Drawer, форме она не нужна. */
  inPanel?: boolean;
}) {
  const [state, formAction, pending] = useActionState(createTemplateAction, initialState);

  return (
    <form
      action={formAction}
      className={inPanel ? '' : 'rounded-card border border-line bg-surface p-4'}
    >
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent-text">
          <svg
            aria-hidden
            className="h-5 w-5"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.6}
            viewBox="0 0 24 24"
          >
            <rect height="16" rx="2" width="18" x="3" y="5" />
            <path d="M3 10h18M8 3v4M16 3v4" />
          </svg>
        </span>
        <div>
          <h2 className="text-sm font-semibold text-ink">Создать квартальное расписание</h2>
          <p className="mt-0.5 text-xs text-muted">
            Автоматически создаст занятия для выбранной группы
          </p>
        </div>
      </div>

      <div className="mt-3 grid gap-2 sm:grid-cols-[2fr_1fr_1fr_auto]">
        <label className={labelClass}>
          Группа
          <select name="groupId" required className={inputClass} defaultValue="">
            <option value="" disabled>
              Выберите группу
            </option>
            {groups.map((group) => (
              <option key={group.id} value={group.id}>
                {/* Зал в подписи: «Младшая» есть в двух залах (#72). */}
                {group.hallName ? `${group.hallName} · ${group.name}` : group.name}
              </option>
            ))}
          </select>
        </label>

        <label className={labelClass}>
          Год
          <input
            type="number"
            name="year"
            required
            min={2020}
            max={2100}
            defaultValue={defaultYear}
            className={inputClass}
          />
        </label>

        <label className={labelClass}>
          Квартал
          <select name="quarter" defaultValue={String(defaultQuarter)} className={inputClass}>
            {[1, 2, 3, 4].map((quarter) => (
              <option key={quarter} value={quarter}>
                {quarter} квартал
              </option>
            ))}
          </select>
        </label>

        <button
          type="submit"
          disabled={pending}
          className="h-[38px] self-end rounded-md bg-accent-fill px-5 text-sm font-medium text-white hover:bg-accent-text disabled:opacity-60"
        >
          {pending ? 'Создание…' : 'Создать'}
        </button>
      </div>

      <StateMessages state={state} />
    </form>
  );
}

/** Добавление слота: день недели, локальное время клуба, зал и тренер. */
export function AddSlotForm({
  templateId,
  halls,
  trainers,
}: {
  templateId: string;
  halls: { id: string; name: string }[];
  trainers: { id: string; displayName: string }[];
}) {
  const [state, formAction, pending] = useActionState(addSlotAction, initialState);

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="templateId" value={templateId} />

      <div className="grid gap-3 sm:grid-cols-3">
        <label className={labelClass}>
          День недели
          <select name="weekday" required className={inputClass} defaultValue="">
            <option value="" disabled>
              выберите день
            </option>
            {WEEKDAYS.map((day) => (
              <option key={day.value} value={day.value}>
                {day.label}
              </option>
            ))}
          </select>
        </label>
        <label className={labelClass}>
          Начало
          <input
            type="time"
            name="startTime"
            required
            defaultValue="18:00"
            className={inputClass}
          />
        </label>
        <label className={labelClass}>
          Окончание
          <input type="time" name="endTime" required defaultValue="19:30" className={inputClass} />
        </label>
        <label className={labelClass}>
          Зал
          <select name="hallId" className={inputClass} defaultValue="">
            <option value="">не назначен</option>
            {halls.map((hall) => (
              <option key={hall.id} value={hall.id}>
                {hall.name}
              </option>
            ))}
          </select>
        </label>
        <label className={labelClass}>
          Тренер
          <select name="trainerId" className={inputClass} defaultValue="">
            <option value="">не назначен</option>
            {trainers.map((trainer) => (
              <option key={trainer.id} value={trainer.id}>
                {trainer.displayName}
              </option>
            ))}
          </select>
        </label>
      </div>

      <p className="text-xs text-muted">
        Время указывается по часовому поясу клуба. Слоты внутри одного расписания не должны
        пересекаться.
      </p>

      <StateMessages state={state} />

      <button type="submit" disabled={pending} className={`${buttonClass} self-start`}>
        {pending ? '…' : 'Добавить слот'}
      </button>
    </form>
  );
}

/**
 * Правка слота (#76): день, время, зал и тренер.
 *
 * Доступна и после публикации: расписание меняется в течение квартала. Уже
 * созданные занятия при этом не переписываются (BR-009).
 */
export function EditSlotForm({
  templateId,
  slot,
  halls,
  trainers,
}: {
  templateId: string;
  slot: {
    id: string;
    weekday: string;
    startTime: string;
    endTime: string;
    hallId: string | null;
    trainerId: string | null;
  };
  halls: { id: string; name: string }[];
  trainers: { id: string; displayName: string }[];
}) {
  const [state, formAction, pending] = useActionState(updateSlotAction, initialState);

  return (
    <form action={formAction} className="flex w-64 flex-col gap-2">
      <input type="hidden" name="templateId" value={templateId} />
      <input type="hidden" name="slotId" value={slot.id} />

      <select name="weekday" className={inputClass} defaultValue={slot.weekday}>
        {WEEKDAYS.map((day) => (
          <option key={day.value} value={day.value}>
            {day.label}
          </option>
        ))}
      </select>

      <div className="flex gap-2">
        <input
          type="time"
          name="startTime"
          required
          defaultValue={slot.startTime}
          className={inputClass}
        />
        <input
          type="time"
          name="endTime"
          required
          defaultValue={slot.endTime}
          className={inputClass}
        />
      </div>

      <select name="hallId" className={inputClass} defaultValue={slot.hallId ?? ''}>
        <option value="">зал не назначен</option>
        {halls.map((hall) => (
          <option key={hall.id} value={hall.id}>
            {hall.name}
          </option>
        ))}
      </select>

      <select name="trainerId" className={inputClass} defaultValue={slot.trainerId ?? ''}>
        <option value="">тренер не назначен</option>
        {trainers.map((trainer) => (
          <option key={trainer.id} value={trainer.id}>
            {trainer.displayName}
          </option>
        ))}
      </select>

      <StateMessages state={state} />

      <button type="submit" disabled={pending} className={buttonClass}>
        {pending ? '…' : 'Сохранить слот'}
      </button>
    </form>
  );
}

/**
 * Материализация занятий.
 *
 * Пересоздание удаляет только будущие занятия: прошедшие остаются, иначе
 * потерялась бы посещаемость.
 */
export function GenerateForm({ templateId }: { templateId: string }) {
  const [state, formAction, pending] = useActionState(generateSessionsAction, initialState);

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="templateId" value={templateId} />

      <label className="flex items-center gap-2 text-xs text-muted">
        <input type="checkbox" name="regenerate" />
        пересоздать занятия квартала (удаляются только будущие)
      </label>

      <StateMessages state={state} />

      <button type="submit" disabled={pending} className={`${buttonClass} self-start`}>
        {pending ? 'Генерация…' : 'Создать занятия из расписания'}
      </button>
    </form>
  );
}

/** Перенос занятия: шаблон при этом не меняется (BR-009). */
export function MoveSessionForm({ sessionId }: { sessionId: string }) {
  const [state, formAction, pending] = useActionState(moveSessionAction, initialState);

  return (
    <form action={formAction} className="flex flex-col gap-2">
      <input type="hidden" name="sessionId" value={sessionId} />

      <div className="grid gap-2 sm:grid-cols-3">
        <label className={labelClass}>
          Новая дата
          <input type="date" name="date" required className={inputClass} />
        </label>
        <label className={labelClass}>
          Начало
          <input type="time" name="startTime" required className={inputClass} />
        </label>
        <label className={labelClass}>
          Окончание
          <input type="time" name="endTime" required className={inputClass} />
        </label>
      </div>

      <label className={labelClass}>
        Причина переноса
        <input name="reason" required maxLength={500} className={inputClass} />
      </label>

      <StateMessages state={state} />

      <button type="submit" disabled={pending} className={`${buttonClass} self-start`}>
        {pending ? '…' : 'Перенести занятие'}
      </button>
      <p className="text-xs text-muted">
        Квартальное расписание не изменится: правка касается только этого занятия.
      </p>
    </form>
  );
}

/** Отмена занятия с обязательной причиной. */
export function CancelSessionForm({ sessionId }: { sessionId: string }) {
  const [state, formAction, pending] = useActionState(cancelSessionAction, initialState);

  return (
    <form action={formAction} className="flex flex-col gap-2">
      <input type="hidden" name="sessionId" value={sessionId} />

      <label className={labelClass}>
        Причина отмены
        <input name="reason" required maxLength={500} className={inputClass} />
      </label>

      <StateMessages state={state} />

      <button
        type="submit"
        disabled={pending}
        className="self-start rounded-md border border-red-300 bg-surface px-4 py-2 text-sm text-red-700 hover:bg-red-50 disabled:opacity-60"
      >
        {pending ? '…' : 'Отменить занятие'}
      </button>
    </form>
  );
}

/**
 * Занятие вручную: разовое или задним числом.
 *
 * Нужно клубам, которые начали работать до внедрения системы: иначе прошедшие
 * занятия не попадают в посещаемость, а разовые занятия вне расписания не
 * существуют вовсе. Причина обязательна — по ней в карточке видно, откуда
 * занятие взялось.
 *
 * Зал и тренер необязательны: занятие могло быть без назначенного зала, а
 * тренера могли завести позже. Накладки проверяются только для будущих занятий
 * (в прошлом расписание часто велось иначе), поэтому задним числом можно
 * добавить занятие, пересекающееся с существующим.
 */
export function CreateSessionForm({
  groups,
  halls,
  trainers,
  today,
}: {
  groups: { id: string; name: string; hallName: string | null }[];
  halls: { id: string; name: string }[];
  trainers: { id: string; name: string }[];
  today: string;
}) {
  const [state, formAction, pending] = useActionState(createSessionAction, initialState);

  if (groups.length === 0) {
    return (
      <p className="text-xs text-muted">
        Сначала создайте группу: занятие всегда принадлежит группе.
      </p>
    );
  }

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <label className={labelClass}>
          Группа
          <select name="groupId" required defaultValue="" className={inputClass}>
            <option value="" disabled>
              выберите группу
            </option>
            {groups.map((group) => (
              <option key={group.id} value={group.id}>
                {/* Зал обязателен в подписи: «Младшая» есть в двух залах (#72). */}
                {group.hallName ? `${group.hallName} · ${group.name}` : group.name}
              </option>
            ))}
          </select>
        </label>

        <label className={labelClass}>
          Дата
          <input type="date" name="date" required defaultValue={today} className={inputClass} />
        </label>

        <label className={labelClass}>
          Начало
          <input type="time" name="startTime" required className={inputClass} />
        </label>

        <label className={labelClass}>
          Окончание
          <input type="time" name="endTime" required className={inputClass} />
        </label>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <label className={labelClass}>
          Зал (необязательно)
          <select name="hallId" defaultValue="" className={inputClass}>
            <option value="">без зала</option>
            {halls.map((hall) => (
              <option key={hall.id} value={hall.id}>
                {hall.name}
              </option>
            ))}
          </select>
        </label>

        <label className={labelClass}>
          Тренер (необязательно)
          <select name="trainerId" defaultValue="" className={inputClass}>
            <option value="">без тренера</option>
            {trainers.map((trainer) => (
              <option key={trainer.id} value={trainer.id}>
                {trainer.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className={labelClass}>
        Причина
        <input
          name="reason"
          required
          maxLength={500}
          placeholder="Например: занесение занятий за прошлый месяц"
          className={inputClass}
        />
      </label>

      <p className="text-xs text-muted">
        Причина попадет в карточку занятия и в журнал аудита: по ней видно, что занятие добавлено
        вручную, а не пришло из расписания.
      </p>

      <StateMessages state={state} />

      <button type="submit" disabled={pending} className={`${buttonClass} self-start`}>
        {pending ? 'Добавление…' : 'Добавить занятие'}
      </button>
    </form>
  );
}
