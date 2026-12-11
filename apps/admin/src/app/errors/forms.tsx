'use client';

import { useActionState } from 'react';

import { primaryButtonClass, secondaryButtonClass } from '@/components/ui';
import { type ErrorStatusState, updateErrorStatusAction } from './actions';

const initial: ErrorStatusState = {};

/** Кнопки смены статуса группы: показываются только переходы из текущего. */
export function ErrorStatusButtons({ id, status }: { id: string; status: string }) {
  const [state, formAction, pending] = useActionState(
    async (_previous: ErrorStatusState, formData: FormData) =>
      updateErrorStatusAction(id, String(formData.get('status'))),
    initial,
  );

  return (
    <form action={formAction} className="flex flex-col items-end gap-2">
      <div className="flex flex-wrap gap-2">
        {status !== 'RESOLVED' ? (
          <button
            className={primaryButtonClass}
            type="submit"
            name="status"
            value="RESOLVED"
            disabled={pending}
          >
            Решено
          </button>
        ) : null}
        {status !== 'IGNORED' ? (
          <button
            className={secondaryButtonClass}
            type="submit"
            name="status"
            value="IGNORED"
            disabled={pending}
          >
            Игнорировать
          </button>
        ) : null}
        {status !== 'OPEN' ? (
          <button
            className={secondaryButtonClass}
            type="submit"
            name="status"
            value="OPEN"
            disabled={pending}
          >
            Открыть снова
          </button>
        ) : null}
      </div>
      {state.error ? (
        <p className="text-sm text-danger-text" role="alert">
          {state.error}
        </p>
      ) : null}
      {state.success ? (
        <p className="text-sm text-success-text" role="status">
          {state.success}
        </p>
      ) : null}
    </form>
  );
}
