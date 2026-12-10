import { PrismaService } from '../src/prisma/prisma.service';
import { PrismaSchedulingRepository } from '../src/modules/scheduling/scheduling.repository';

/**
 * Фильтр занятий по группе вместе с областью видимости (#214).
 *
 * У тренера и родителя список занятий ограничен видимыми группами. Раньше это
 * ограничение перезаписывало фильтр `groupId`, и запрос «занятия группы A»
 * возвращал занятия всех видимых групп. Проверяется на реальной БД, потому что
 * дефект был в составлении условия Prisma, а не в сервисе.
 *
 * Требует примененной миграции в octagon_test (см. docs/27-local-development.md).
 */
describe('Занятия: фильтр по группе и область видимости (db e2e, #214)', () => {
  const prisma = new PrismaService();
  const repository = new PrismaSchedulingRepository(prisma);
  const groupIds: string[] = [];
  const from = new Date('2031-03-01T00:00:00Z');
  const to = new Date('2031-03-08T00:00:00Z');

  beforeAll(async () => {
    const stamp = Date.now();
    for (const [index, name] of ['A', 'B', 'C'].entries()) {
      const group = await prisma.db.group.create({
        data: { name: `Фильтр ${name} ${stamp}` },
        select: { id: true },
      });
      groupIds.push(group.id);
      await prisma.db.trainingSession.create({
        data: {
          groupId: group.id,
          startsAt: new Date(`2031-03-0${index + 2}T12:00:00Z`),
          endsAt: new Date(`2031-03-0${index + 2}T13:00:00Z`),
        },
      });
    }
  });

  afterAll(async () => {
    await prisma.db.trainingSession.deleteMany({ where: { groupId: { in: groupIds } } });
    await prisma.db.group.deleteMany({ where: { id: { in: groupIds } } });
    await prisma.onModuleDestroy();
  });

  it('тренер с двумя группами получает занятия только запрошенной группы', async () => {
    const [groupA, groupB] = groupIds;

    const sessions = await repository.listSessions({
      from,
      to,
      groupId: groupA,
      visibleGroupIds: [groupA, groupB],
    });

    expect(sessions.map((session) => session.groupId)).toEqual([groupA]);
  });

  it('без фильтра по группе отдает все видимые группы и только их', async () => {
    const [groupA, groupB] = groupIds;

    const sessions = await repository.listSessions({
      from,
      to,
      visibleGroupIds: [groupA, groupB],
    });

    expect(sessions.map((session) => session.groupId).sort()).toEqual([groupA, groupB].sort());
  });

  it('группа вне области видимости дает пустой список', async () => {
    const [groupA, groupB, groupC] = groupIds;

    const sessions = await repository.listSessions({
      from,
      to,
      groupId: groupC,
      visibleGroupIds: [groupA, groupB],
    });

    expect(sessions).toEqual([]);
  });

  it('администратор без ограничений фильтрует по группе', async () => {
    const [, groupB] = groupIds;

    const sessions = await repository.listSessions({
      from,
      to,
      groupId: groupB,
      visibleGroupIds: null,
    });

    expect(sessions.map((session) => session.groupId)).toEqual([groupB]);
  });
});
