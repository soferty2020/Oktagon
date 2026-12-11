import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppEnvironment } from '@octagon/config';
import { createTransport } from 'nodemailer';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/**
 * Транспорт писем. Абстрактный класс — DI-токен: в тестах подменяется, а
 * сервисы не знают о nodemailer.
 */
export abstract class MailTransport {
  abstract send(message: MailMessage & { from: string }): Promise<void>;
}

/** SMTP через nodemailer: строка подключения целиком в `SMTP_URL`. */
@Injectable()
export class SmtpMailTransport extends MailTransport {
  private readonly transport;

  constructor(config: ConfigService<AppEnvironment, true>) {
    super();
    const url = config.get('SMTP_URL', { infer: true });
    this.transport = url ? createTransport(url) : null;
  }

  async send(message: MailMessage & { from: string }): Promise<void> {
    if (!this.transport) {
      throw new Error('SMTP_URL не задан');
    }
    await this.transport.sendMail(message);
  }
}

/**
 * Отправка писем (#240, ADR-0024).
 *
 * Провайдер — любой SMTP: владелец клуба выбирает его сам, и привязка к API
 * конкретного сервиса здесь не нужна. Без `SMTP_URL` отправка выключена:
 * `send` возвращает `false`, а вызывающий решает, что делать (например, в
 * local вывести ссылку в лог).
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  constructor(
    private readonly transport: MailTransport,
    private readonly config: ConfigService<AppEnvironment, true>,
  ) {}

  get enabled(): boolean {
    return Boolean(this.config.get('SMTP_URL', { infer: true }));
  }

  /** Отправляет письмо. `false` — почта не настроена или отправка не удалась. */
  async send(message: MailMessage): Promise<boolean> {
    if (!this.enabled) {
      return false;
    }
    try {
      await this.transport.send({
        ...message,
        from: this.config.get('MAIL_FROM', { infer: true }) ?? '',
      });
      return true;
    } catch (error) {
      // Адрес получателя в лог не пишется: это персональные данные.
      this.logger.error(
        `Не удалось отправить письмо «${message.subject}»`,
        error instanceof Error ? error.message : String(error),
      );
      return false;
    }
  }
}
