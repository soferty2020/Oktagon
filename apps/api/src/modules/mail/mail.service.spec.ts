import type { ConfigService } from '@nestjs/config';

import { MailService, type MailTransport } from './mail.service';

function configWith(values: Record<string, string | undefined>): ConfigService<never, true> {
  return { get: (key: string) => values[key] } as unknown as ConfigService<never, true>;
}

describe('MailService', () => {
  const message = { to: 'parent@example.com', subject: 'Тема', text: 'Текст' };

  it('без SMTP_URL ничего не отправляет и возвращает false', async () => {
    const transport = { send: jest.fn() } as unknown as MailTransport;
    const service = new MailService(transport, configWith({}));

    expect(service.enabled).toBe(false);
    await expect(service.send(message)).resolves.toBe(false);
    expect(transport.send).not.toHaveBeenCalled();
  });

  it('отправляет письмо от MAIL_FROM', async () => {
    const send = jest.fn().mockResolvedValue(undefined);
    const service = new MailService(
      { send } as unknown as MailTransport,
      configWith({
        SMTP_URL: 'smtp://smtp.example.com',
        MAIL_FROM: 'OCTAGON <no-reply@example.com>',
      }),
    );

    await expect(service.send(message)).resolves.toBe(true);
    expect(send).toHaveBeenCalledWith({ ...message, from: 'OCTAGON <no-reply@example.com>' });
  });

  it('ошибка SMTP не пробрасывается: возвращается false', async () => {
    const send = jest.fn().mockRejectedValue(new Error('535 auth failed'));
    const service = new MailService(
      { send } as unknown as MailTransport,
      configWith({ SMTP_URL: 'smtp://smtp.example.com', MAIL_FROM: 'a@example.com' }),
    );

    await expect(service.send(message)).resolves.toBe(false);
  });
});
