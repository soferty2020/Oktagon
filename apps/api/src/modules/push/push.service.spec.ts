import type { PushMessage, PushTransport } from './fcm.transport';
import type { PushRepository } from './push.repository';
import { PushService } from './push.service';

const message: PushMessage = {
  title: 'Старшая группа',
  body: 'Иван Тренеров: Занятие переносится',
  data: { type: 'chat.message', conversationId: 'conv-1', messageId: 'msg-1' },
  channel: 'chat',
};

describe('PushService (#279)', () => {
  let devices: jest.Mocked<PushRepository>;
  let transport: { enabled: boolean; send: jest.Mock };
  let service: PushService;

  beforeEach(() => {
    devices = {
      upsert: jest.fn().mockResolvedValue(undefined),
      removeForUser: jest.fn().mockResolvedValue(undefined),
      removeTokens: jest.fn().mockResolvedValue(undefined),
      devicesOfActiveUsers: jest.fn().mockResolvedValue([
        { token: 'token-a', platform: 'ANDROID' },
        { token: 'token-b', platform: 'IOS' },
      ]),
    } as unknown as jest.Mocked<PushRepository>;
    transport = { enabled: true, send: jest.fn().mockResolvedValue('sent') };
    service = new PushService(devices, transport as unknown as PushTransport);
  });

  it('регистрирует и удаляет устройство текущего пользователя', async () => {
    await service.registerDevice('user-1', { token: 'token-a', platform: 'ANDROID' });
    await service.removeDevice('user-1', 'token-a');

    expect(devices.upsert).toHaveBeenCalledWith({
      userId: 'user-1',
      token: 'token-a',
      platform: 'ANDROID',
    });
    expect(devices.removeForUser).toHaveBeenCalledWith('user-1', 'token-a');
  });

  it('отправляет на все устройства получателей без повторов пользователей', async () => {
    await service.notifyUsers(['user-1', 'user-2', 'user-1'], message);

    expect(devices.devicesOfActiveUsers).toHaveBeenCalledWith(['user-1', 'user-2']);
    expect(transport.send).toHaveBeenCalledTimes(2);
    expect(transport.send).toHaveBeenCalledWith('token-a', message);
    expect(devices.removeTokens).toHaveBeenCalledWith([]);
  });

  it('без ключа FCM ничего не отправляет', async () => {
    transport.enabled = false;

    await service.notifyUsers(['user-1'], message);

    expect(devices.devicesOfActiveUsers).not.toHaveBeenCalled();
    expect(transport.send).not.toHaveBeenCalled();
  });

  it('забывает недействительные токены', async () => {
    transport.send.mockImplementation((token: string) =>
      Promise.resolve(token === 'token-b' ? 'invalid-token' : 'sent'),
    );

    await service.notifyUsers(['user-1'], message);

    expect(devices.removeTokens).toHaveBeenCalledWith(['token-b']);
  });

  it('сбой отправки не бросает и не удаляет токены', async () => {
    transport.send.mockRejectedValue(new Error('FCM ответил 503'));

    await expect(service.notifyUsers(['user-1'], message)).resolves.toBeUndefined();
    expect(devices.removeTokens).toHaveBeenCalledWith([]);
  });

  it('сбой БД не бросает', async () => {
    devices.devicesOfActiveUsers.mockRejectedValue(new Error('db down'));

    await expect(service.notifyUsers(['user-1'], message)).resolves.toBeUndefined();
  });

  it('сжимает текст в одну строку и обрезает длинный', async () => {
    await service.notifyUsers(['user-1'], {
      ...message,
      body: `Строка\n\nвторая ${'я'.repeat(300)}`,
    });

    const sent = transport.send.mock.calls[0]?.[1] as PushMessage;
    expect(sent.body.startsWith('Строка вторая я')).toBe(true);
    expect(sent.body).toHaveLength(160);
    expect(sent.body.endsWith('…')).toBe(true);
  });
});
