import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { describePasswordResetError, validateNewPassword } from './password-reset.ts';

describe('validateNewPassword', () => {
  it('принимает пароль от 8 символов, совпадающий с повтором', () => {
    assert.equal(validateNewPassword('Secret-2026', 'Secret-2026'), null);
  });

  it('отклоняет короткий пароль и несовпадение', () => {
    assert.match(validateNewPassword('short', 'short') ?? '', /не короче 8/);
    assert.equal(validateNewPassword('Secret-2026', 'Secret-2027'), 'Пароли не совпадают');
  });
});

describe('describePasswordResetError', () => {
  it('недействительная ссылка — один текст с подсказкой запросить новую', () => {
    assert.match(describePasswordResetError(400, 'PASSWORD_RESET_INVALID'), /Запросите новую/);
  });

  it('5xx без кода — «сервис недоступен»', () => {
    assert.match(describePasswordResetError(503), /недоступен/);
  });
});
