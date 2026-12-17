import { redirect } from 'next/navigation';

/**
 * Старый адрес журнала действий (#277): журнал переехал в раздел «Журнал»,
 * рядом с ошибками. Перенаправление сохраняет закладки и ссылки.
 */
export default function LegacyAuditPage() {
  redirect('/journal');
}
