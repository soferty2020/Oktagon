import { PrismaSchedulingRepository } from '../src/modules/scheduling/scheduling.repository';
import { PrismaService } from '../src/prisma/prisma.service';

/**
 * Подпись тренера у занятия без собственного тренера (#219).
 *
 * Разовое занятие создается без тренера, и экраны показывали «тренер не
 * назначен», хотя группу ведет основной тренер. Репозиторий подставляет имя
 * основного тренера группы, но не `trainerId`: это подпись, а не назначение.
 *
 * Требует примененной миграции в octagon_test (см. docs/27-local-development.md).
 */
describe('Занятия: тренер группы как подпись (db e2e, #219)', () => {
  const prisma = new PrismaService();
  const repository = new PrismaSchedulingRepository(prisma);
  const from = new Date('2031-04-01T00:00:00Z');
  const to = new Date('2031-04-08T00:00:00Z');
  let groupId = '';
  const trainerIds: string[] = [];

  beforeAll(async () => {
    const stamp = Date.now();
    const group = await prisma.db.group.create({
      data: { name: `Тренер группы ${stamp}` },
      select: { id: true },
    });
    groupId = group.id;

    for (const [displayName, isPrimary] of [
      [`Второй ${stamp}`, false],
      [`Основной ${stamp}`, true],
    ] as const) {
      const trainer = await prisma.db.trainerProfile.create({
        data: { displayName },
        select: { id: true },
      });
      trainerIds.push(trainer.id);
      await prisma.db.groupTrainer.create({
        data: { groupId, trainerProfileId: trainer.id, isPrimary },
      });
    }

    await prisma.db.trainingSession.create({
      data: {
        groupId,
        startsAt: new Date('2031-04-02T12:00:00Z'),
        endsAt: new Date('2031-04-02T13:00:00Z'),
      },
    });
    await prisma.db.trainingSession.create({
      data: {
        groupId,
        trainerProfileId: trainerIds[0],
        startsAt: new Date('2031-04-03T12:00:00Z'),
        endsAt: new Date('2031-04-03T13:00:00Z'),
      },
    });
  });

  afterAll(async () => {
    await prisma.db.trainingSession.deleteMany({ where: { groupId } });
    await prisma.db.groupTrainer.deleteMany({ where: { groupId } });
    await prisma.db.group.deleteMany({ where: { id: groupId } });
    await prisma.db.trainerProfile.deleteMany({ where: { id: { in: trainerIds } } });
    await prisma.onModuleDestroy();
  });

  it('занятие без тренера подписано основным тренером группы, trainerId пуст', async () => {
    const [withoutTrainer] = await repository.listSessions({ from, to, groupId });

    expect(withoutTrainer.trainerId).toBeNull();
    expect(withoutTrainer.trainerName).toMatch(/^Основной /);
  });

  it('собственный тренер занятия важнее тренера группы', async () => {
    const sessions = await repository.listSessions({ from, to, groupId });

    expect(sessions[1].trainerId).toBe(trainerIds[0]);
    expect(sessions[1].trainerName).toMatch(/^Второй /);
  });
});
