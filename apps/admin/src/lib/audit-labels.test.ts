import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES } from '@octagon/contracts';

import { auditActionLabel, auditEntityLabel } from './audit-labels.ts';

/**
 * Полнота словаря журнала (#277): без перевода администратор видит в журнале
 * технический код вроде `competition.entry_added`. Новое действие в контракте
 * без подписи должно ронять тест, а не тихо попадать в интерфейс кодом.
 */
describe('журнал действий: подписи', () => {
  it('у каждого действия из контракта есть русская подпись', () => {
    const missing = AUDIT_ACTIONS.filter((action) => auditActionLabel(action) === action);
    assert.deepEqual(missing, []);
  });

  it('у каждой сущности из контракта есть русская подпись', () => {
    const missing = AUDIT_ENTITY_TYPES.filter((entity) => auditEntityLabel(entity) === entity);
    assert.deepEqual(missing, []);
  });

  it('неизвестный код показывается как есть', () => {
    assert.equal(auditActionLabel('future.action'), 'future.action');
  });
});
