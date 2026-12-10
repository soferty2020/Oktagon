import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseThemePreference, themeAttribute } from './theme.ts';

test('незнакомое значение cookie означает тему системы', () => {
  assert.equal(parseThemePreference(undefined), 'system');
  assert.equal(parseThemePreference(''), 'system');
  assert.equal(parseThemePreference('blue'), 'system');
  assert.equal(parseThemePreference('system'), 'system');
});

test('явный выбор сохраняется', () => {
  assert.equal(parseThemePreference('light'), 'light');
  assert.equal(parseThemePreference('dark'), 'dark');
});

test('для темы системы атрибут data-theme не ставится', () => {
  assert.equal(themeAttribute('system'), undefined);
  assert.equal(themeAttribute('dark'), 'dark');
  assert.equal(themeAttribute('light'), 'light');
});
