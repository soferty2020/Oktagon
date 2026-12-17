import { Test } from '@nestjs/testing';

import { AppModule } from '../src/app.module';
import { AttendanceRepository } from '../src/modules/attendance/attendance.repository';
import { ChatService } from '../src/modules/chat/chat.service';
import { PushTransport } from '../src/modules/push/fcm.transport';
import { PushRepository } from '../src/modules/push/push.repository';
import { PrismaService } from '../src/prisma';

/**
 * Пуш-уведомления (#279, ADR-0028) на настоящей БД: хранение токенов, выбор
 * тренеров занятия и рассылка о новом сообщении. FCM подменён.
 */
describe('Пуш-уведомления (db e2e)', () => {
  let prisma: PrismaService;
  let devices: PushRepository;
  let attendance: AttendanceRepository;
  let chat: ChatService;
  const transport = { enabled: true, send: jest.fn().mockResolvedValue('sent') };
  const stamp = Date.now();

  async function user(key: string, status: 'ACTIVE' | 'BLOCKED' = 'ACTIVE'): Promise<string> {
    const created = await prisma.db.user.create({
      data: {
        email: `push-${key}-${stamp}@example.com`,
        firstName: key,
        lastName: 'Push',
        role: 'STAFF',
        status,
      },
      select: { id: true },
    });
    return created.id;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PushTransport)
      .useValue(transport)
      .compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    devices = moduleRef.get(PushRepository);
    attendance = moduleRef.get(AttendanceRepository);
    chat = moduleRef.get(ChatService);
  });

  it('токен один на устройство: вход другим аккаунтом переносит его', async () => {
    const first = await user('first');
    const second = await user('second');
    const token = `token-move-${stamp}`;

    await devices.upsert({ userId: first, token, platform: 'ANDROID' });
    await devices.upsert({ userId: second, token, platform: 'ANDROID' });

    expect(await devices.devicesOfActiveUsers([first])).toEqual([]);
    expect(await devices.devicesOfActiveUsers([second])).toEqual([
      { token, platform: 'ANDROID' },
    ]);

    // Чужой токен удалить нельзя.
    await devices.removeForUser(first, token);
    expect(await devices.devicesOfActiveUsers([second])).toHaveLength(1);
    await devices.removeForUser(second, token);
    expect(await devices.devicesOfActiveUsers([second])).toEqual([]);
  });

  it('заблокированным пуши не отправляются', async () => {
    const blocked = await user('blocked', 'BLOCKED');
    await devices.upsert({ userId: blocked, token: `token-blocked-${stamp}`, platform: 'IOS' });

    expect(await devices.devicesOfActiveUsers([blocked])).toEqual([]);
  });

  it('тренеры занятия: действующие тренеры группы и замена, без снятых', async () => {
    const lead = await user('lead');
    const removed = await user('removed');
    const substitute = await user('substitute');
    const [leadProfile, removedProfile, substituteProfile, noAccount] = await Promise.all([
      prisma.db.trainerProfile.create({ data: { userId: lead, displayName: `Lead ${stamp}` } }),
      prisma.db.trainerProfile.create({
        data: { userId: removed, displayName: `Removed ${stamp}` },
      }),
      prisma.db.trainerProfile.create({
        data: { userId: substitute, displayName: `Sub ${stamp}` },
      }),
      prisma.db.trainerProfile.create({ data: { displayName: `No account ${stamp}` } }),
    ]);
    const group = await prisma.db.group.create({ data: { name: `Push группа ${stamp}` } });
    await prisma.db.groupTrainer.createMany({
      data: [
        { groupId: group.id, trainerProfileId: leadProfile.id },
        { groupId: group.id, trainerProfileId: noAccount.id },
        { groupId: group.id, trainerProfileId: removedProfile.id, unassignedAt: new Date() },
      ],
    });
    const session = await prisma.db.trainingSession.create({
      data: {
        groupId: group.id,
        trainerProfileId: substituteProfile.id,
        startsAt: new Date('2026-12-20T13:00:00.000Z'),
        endsAt: new Date('2026-12-20T14:30:00.000Z'),
      },
    });

    const trainers = await attendance.listSessionTrainerUserIds(session.id);
    expect(trainers.sort()).toEqual([lead, substitute].sort());
  });

  it('новое сообщение уходит на устройства собеседника, но не отправителя', async () => {
    const sender = await user('sender');
    const recipient = await user('recipient');
    await prisma.db.trainerProfile.create({
      data: { userId: recipient, displayName: `Recipient ${stamp}` },
    });
    await devices.upsert({ userId: sender, token: `token-sender-${stamp}`, platform: 'IOS' });
    await devices.upsert({
      userId: recipient,
      token: `token-recipient-${stamp}`,
      platform: 'ANDROID',
    });
    transport.send.mockClear();

    const conversation = await chat.create(sender, { participantIds: [recipient] });
    await chat.sendMessage(sender, conversation.id, { body: 'Привет' });
    // Рассылка не ждётся ответом: даём ей завершиться.
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(transport.send).toHaveBeenCalledTimes(1);
    expect(transport.send).toHaveBeenCalledWith(
      `token-recipient-${stamp}`,
      expect.objectContaining({
        title: 'sender Push',
        body: 'Привет',
        data: expect.objectContaining({ type: 'chat.message', conversationId: conversation.id }),
      }),
    );
  });
});
