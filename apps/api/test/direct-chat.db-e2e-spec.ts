import { Test } from '@nestjs/testing';

import { AppModule } from '../src/app.module';
import { ChatService } from '../src/modules/chat/chat.service';
import { PrismaService } from '../src/prisma';

/**
 * Кто с кем может начать личный диалог (#190) — на настоящей БД.
 *
 * Родитель пишет лично только тренеру (действующий профиль тренера), тренер и
 * администраторы — кому угодно.
 */
describe('Личные диалоги: правила (db e2e)', () => {
  let prisma: PrismaService;
  let chat: ChatService;
  const stamp = Date.now();
  const ids: Record<string, string> = {};
  let groupId = '';
  let athleteId = '';

  async function user(key: string, role: 'MEMBER' | 'STAFF' | 'SUPERADMIN'): Promise<string> {
    const created = await prisma.db.user.create({
      data: {
        email: `dm-${key}-${stamp}@example.com`,
        firstName: key,
        lastName: 'DM',
        role,
        status: 'ACTIVE',
      },
      select: { id: true },
    });
    ids[key] = created.id;
    return created.id;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    chat = moduleRef.get(ChatService);

    await user('parent', 'MEMBER');
    await user('otherParent', 'MEMBER');
    await user('admin', 'SUPERADMIN');
    const trainerId = await user('trainer', 'STAFF');
    const trainerProfile = await prisma.db.trainerProfile.create({
      data: { userId: trainerId, displayName: `Тренер ${stamp}` },
    });

    // Для списка собеседников (#195): тренер ведёт группу ребёнка родителя,
    // второй тренер — нет, третий в архиве, у четвёртого аккаунт заблокирован.
    const otherTrainerId = await user('otherTrainer', 'STAFF');
    await prisma.db.trainerProfile.create({
      data: { userId: otherTrainerId, displayName: `Другой тренер ${stamp}` },
    });
    const archivedTrainerId = await user('archivedTrainer', 'STAFF');
    await prisma.db.trainerProfile.create({
      data: {
        userId: archivedTrainerId,
        displayName: `Архивный тренер ${stamp}`,
        archivedAt: new Date(),
      },
    });
    const blockedTrainerId = await user('blockedTrainer', 'STAFF');
    await prisma.db.user.update({ where: { id: blockedTrainerId }, data: { status: 'BLOCKED' } });
    await prisma.db.trainerProfile.create({
      data: { userId: blockedTrainerId, displayName: `Заблокированный тренер ${stamp}` },
    });

    const group = await prisma.db.group.create({ data: { name: `DM группа ${stamp}` } });
    groupId = group.id;
    const athlete = await prisma.db.athlete.create({
      data: { firstName: 'Ребёнок', lastName: `DM ${stamp}` },
    });
    athleteId = athlete.id;
    await prisma.db.userAthlete.create({ data: { userId: ids.parent, athleteId } });
    await prisma.db.groupMembership.create({ data: { groupId, athleteId } });
    await prisma.db.groupTrainer.create({
      data: { groupId, trainerProfileId: trainerProfile.id },
    });
  }, 60_000);

  afterAll(async () => {
    const userIds = Object.values(ids);
    const conversations = await prisma.db.conversationMember.findMany({
      where: { userId: { in: userIds } },
      select: { conversationId: true },
    });
    const conversationIds = [...new Set(conversations.map((row) => row.conversationId))];
    await prisma.db.auditLog.deleteMany({ where: { entityId: { in: conversationIds } } });
    await prisma.db.conversationMember.deleteMany({
      where: { conversationId: { in: conversationIds } },
    });
    await prisma.db.conversation.deleteMany({ where: { id: { in: conversationIds } } });
    await prisma.db.groupTrainer.deleteMany({ where: { groupId } });
    await prisma.db.groupMembership.deleteMany({ where: { groupId } });
    await prisma.db.userAthlete.deleteMany({ where: { athleteId } });
    await prisma.db.athlete.deleteMany({ where: { id: athleteId } });
    await prisma.db.group.deleteMany({ where: { id: groupId } });
    await prisma.db.trainerProfile.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.db.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.onModuleDestroy();
  });

  it('родитель пишет тренеру', async () => {
    const view = await chat.create(ids.parent, { participantIds: [ids.trainer] });
    expect(view.type).toBe('DIRECT');
  });

  it('родитель не может начать диалог с другим родителем', async () => {
    await expect(
      chat.create(ids.parent, { participantIds: [ids.otherParent] }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('родитель не может начать диалог с администратором без профиля тренера', async () => {
    await expect(chat.create(ids.parent, { participantIds: [ids.admin] })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('администратор пишет родителю, и родитель отвечает в этом диалоге', async () => {
    const started = await chat.create(ids.admin, { participantIds: [ids.otherParent] });
    const reply = await chat.create(ids.otherParent, { participantIds: [ids.admin] });

    expect(reply.id).toBe(started.id);
  });

  it('тренер пишет родителю', async () => {
    await expect(
      chat.create(ids.trainer, { participantIds: [ids.otherParent] }),
    ).resolves.toMatchObject({ type: 'DIRECT' });
  });

  describe('список собеседников (#195)', () => {
    it('родителю — действующие тренеры, свой тренер первым', async () => {
      const contacts = await chat.listContacts(ids.parent);
      const userIds = contacts.map((contact) => contact.userId);

      expect(contacts[0]).toMatchObject({ userId: ids.trainer, isMyTrainer: true });
      expect(contacts.find((c) => c.userId === ids.otherTrainer)).toMatchObject({
        isMyTrainer: false,
        displayName: `Другой тренер ${stamp}`,
      });
      expect(userIds).not.toContain(ids.archivedTrainer);
      expect(userIds).not.toContain(ids.blockedTrainer);
      expect(userIds).not.toContain(ids.admin);
      expect(userIds).not.toContain(ids.otherParent);
    });

    it('каждому из списка родитель действительно может написать', async () => {
      const contacts = await chat.listContacts(ids.parent);
      const mine = contacts.filter(
        (c) => c.userId === ids.trainer || c.userId === ids.otherTrainer,
      );
      for (const contact of mine) {
        await expect(
          chat.create(ids.parent, { participantIds: [contact.userId] }),
        ).resolves.toMatchObject({ type: 'DIRECT' });
      }
    });

    it('тренер не видит себя в списке', async () => {
      const contacts = await chat.listContacts(ids.trainer);
      expect(contacts.map((c) => c.userId)).not.toContain(ids.trainer);
    });
  });
});
