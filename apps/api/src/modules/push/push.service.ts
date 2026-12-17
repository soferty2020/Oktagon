import { Injectable, Logger } from '@nestjs/common';
import type { PushPlatform } from '@octagon/contracts';

import { type PushMessage, PushTransport } from './fcm.transport';
import { PushRepository } from './push.repository';

/** Предел длины текста уведомления: шторка всё равно обрезает длинный текст. */
const BODY_LIMIT = 160;

/**
 * Пуш-уведомления (#279, ADR-0028).
 *
 * Без `FCM_SERVICE_ACCOUNT_JSON` отправка выключена, а регистрация устройств
 * работает: токены копятся, и пуши пойдут сразу после настройки ключа.
 *
 * Отправка никогда не бросает и не должна ждаться ответом: сбой Firebase не
 * должен ломать отправку сообщения в чат или предупреждение об отсутствии.
 */
@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name);

  constructor(
    private readonly devices: PushRepository,
    private readonly transport: PushTransport,
  ) {}

  async registerDevice(
    userId: string,
    input: { token: string; platform: PushPlatform },
  ): Promise<void> {
    await this.devices.upsert({ userId, token: input.token, platform: input.platform });
  }

  async removeDevice(userId: string, token: string): Promise<void> {
    await this.devices.removeForUser(userId, token);
  }

  /** Отправляет уведомление на все устройства пользователей. Не бросает. */
  async notifyUsers(userIds: string[], message: PushMessage): Promise<void> {
    if (!this.transport.enabled) {
      return;
    }
    try {
      const unique = [...new Set(userIds)];
      const devices = await this.devices.devicesOfActiveUsers(unique);
      const prepared: PushMessage = { ...message, body: truncate(message.body, BODY_LIMIT) };

      const results = await Promise.allSettled(
        devices.map((device) => this.transport.send(device.token, prepared)),
      );

      const invalid: string[] = [];
      let failed = 0;
      results.forEach((result, index) => {
        if (result.status === 'fulfilled') {
          if (result.value === 'invalid-token') {
            invalid.push(devices[index]?.token ?? '');
          }
          return;
        }
        failed += 1;
        if (failed === 1) {
          // Одна запись на рассылку: при сбое Firebase все отправки падают
          // одинаково, и лог не должен разрастаться по числу устройств.
          this.logger.warn(
            `Не удалось отправить пуш «${message.data.type ?? ''}»: ${errorText(result.reason)}`,
          );
        }
      });

      await this.devices.removeTokens(invalid.filter(Boolean));
      if (failed > 1) {
        this.logger.warn(`Не доставлено пушей: ${failed} из ${devices.length}`);
      }
    } catch (error) {
      this.logger.error('Сбой рассылки пушей', errorText(error));
    }
  }
}

function truncate(text: string, limit: number): string {
  const singleLine = text.replace(/\s+/g, ' ').trim();
  return singleLine.length > limit ? `${singleLine.slice(0, limit - 1)}…` : singleLine;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
