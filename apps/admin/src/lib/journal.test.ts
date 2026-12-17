import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { actorName, journalHref, journalQuery } from './journal.ts';

describe('раздел «Журнал»: действия', () => {
  it('запрос к API: «по дату» включительно, пустые фильтры не пишутся', () => {
    assert.equal(
      journalQuery(
        { actorUserId: 'u1', from: '2026-12-01', to: '2026-12-31', action: ' ' },
        50,
      ).toString(),
      'limit=50&actorUserId=u1&from=2026-12-01&to=2027-01-01',
    );
  });

  it('клик по пользователю сохраняет фильтры и сбрасывает курсор', () => {
    assert.equal(
      journalHref({ action: 'auth.login_succeeded', cursor: 'c1' }, { actorUserId: 'u1' }),
      '/journal?actorUserId=u1&action=auth.login_succeeded',
    );
  });

  it('следующая страница сохраняет фильтры', () => {
    assert.equal(
      journalHref({ actorUserId: 'u1' }, { cursor: 'c2' }),
      '/journal?actorUserId=u1&cursor=c2',
    );
    assert.equal(journalHref({ actorUserId: 'u1' }, { actorUserId: undefined }), '/journal');
  });

  it('имя автора: ФИО, иначе email, без автора — система', () => {
    assert.equal(actorName({ firstName: 'Олег', lastName: 'С', email: 'a@b' }), 'Олег С');
    assert.equal(actorName({ firstName: '', lastName: '', email: 'a@b' }), 'a@b');
    assert.equal(actorName(null), 'система');
  });
});
