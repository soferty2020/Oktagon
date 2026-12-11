import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { errorListHref, errorListQuery, errorSourceLabel } from './error-labels.ts';

describe('раздел «Ошибки»: фильтры', () => {
  it('по умолчанию — открытые; ALL снимает фильтр статуса', () => {
    assert.equal(errorListQuery({}, 50).toString(), 'limit=50&status=OPEN');
    assert.equal(
      errorListQuery({ status: 'ALL', source: 'API', q: ' boom ' }, 20).toString(),
      'limit=20&source=API&q=boom',
    );
  });

  it('ссылка фильтра сбрасывает курсор и не пишет статус по умолчанию', () => {
    assert.equal(
      errorListHref({ status: 'OPEN', cursor: 'c' }, { source: 'MOBILE' }),
      '/errors?source=MOBILE',
    );
    assert.equal(
      errorListHref({ source: 'API' }, { status: 'RESOLVED' }),
      '/errors?status=RESOLVED&source=API',
    );
    assert.equal(errorListHref({ q: 'x' }, { cursor: 'abc' }), '/errors?q=x&cursor=abc');
    assert.equal(errorListHref({}, {}), '/errors');
  });

  it('подписи источников; неизвестный показывается как есть', () => {
    assert.equal(errorSourceLabel('MOBILE'), 'Приложение');
    assert.equal(errorSourceLabel('OTHER'), 'OTHER');
  });
});
