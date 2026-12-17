import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { isNavActive } from './nav-active.ts';

describe('активный пункт навигации', () => {
  it('«Обзор» активен только на главной', () => {
    assert.equal(isNavActive('/', '/'), true);
    assert.equal(isNavActive('/athletes', '/'), false);
  });

  it('раздел активен на своём адресе и вложенных страницах', () => {
    assert.equal(isNavActive('/athletes', '/athletes'), true);
    assert.equal(isNavActive('/athletes/123', '/athletes'), true);
  });

  it('«Журнал» подсвечен и на вкладке «Ошибки» (#277)', () => {
    assert.equal(isNavActive('/journal', '/journal', ['/errors']), true);
    assert.equal(isNavActive('/errors', '/journal', ['/errors']), true);
    assert.equal(isNavActive('/errors/abc', '/journal', ['/errors']), true);
    assert.equal(isNavActive('/news', '/journal', ['/errors']), false);
  });
});
