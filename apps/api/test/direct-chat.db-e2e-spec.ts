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
    await prisma.db.trainerProfile.create({
      data: { userId: trainerId, displayName: `Тренер ${stamp}` },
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
});
