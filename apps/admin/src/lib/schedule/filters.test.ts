import assert from 'node:assert/strict';
import { test } from 'node:test';

import { applyHallChange, type FilterGroup, groupsForHall } from './filters.ts';

/**
 * Фильтр «зал → группа» на странице «Расписание».
 *
 * Раньше при выбранном зале в селекте групп оставались группы всех залов, а
 * одноимённые группы («Младшая» в каждом зале) нельзя было отличить.
 */
const groups: FilterGroup[] = [
  { id: 'g1', name: 'Младшая', hallId: 'h1', hallName: 'Проезд Энергетиков' },
  { id: 'g2', name: 'Старшая', hallId: 'h1', hallName: 'Проезд Энергетиков' },
  { id: 'g3', name: 'Младшая', hallId: 'h2', hallName: 'Центр' },
  { id: 'g4', name: 'Без зала', hallId: null, hallName: null },
];

test('при выбранном зале в списке только группы этого зала', () => {
  assert.deepEqual(groupsForHall(groups, 'h1'), [
    { id: 'g1', name: 'Младшая' },
    { id: 'g2', name: 'Старшая' },
  ]);
});

test('без зала видны все группы, одноимённые подписаны залом', () => {
  assert.deepEqual(groupsForHall(groups), [
    { id: 'g1', name: 'Младшая · Проезд Энергетиков' },
    { id: 'g2', name: 'Старшая' },
    { id: 'g3', name: 'Младшая · Центр' },
    { id: 'g4', name: 'Без зала' },
  ]);
});

test('смена зала снимает группу другого зала', () => {
  const next = applyHallChange(new URLSearchParams('groupId=g3&hallId=h2'), 'h1', groups);
  assert.equal(next.get('hallId'), 'h1');
  assert.equal(next.get('groupId'), null);
});

test('смена зала сохраняет группу, если она в этом зале', () => {
  const next = applyHallChange(new URLSearchParams('groupId=g1'), 'h1', groups);
  assert.equal(next.get('groupId'), 'g1');
});

test('сброс зала оставляет выбранную группу', () => {
  const next = applyHallChange(new URLSearchParams('groupId=g1&hallId=h1'), '', groups);
  assert.equal(next.get('hallId'), null);
  assert.equal(next.get('groupId'), 'g1');
});
