import { Injectable } from '@nestjs/common';
import type { PushPlatform } from '@octagon/contracts';

import { UserStatus } from '../../../generated/prisma';
import { PrismaService } from '../../prisma/prisma.service';

export interface PushDeviceRecord {
  token: string;
  platform: PushPlatform;
}

/**
 * Устройства для пуш-уведомлений (#279, ADR-0028).
 *
 * Абстрактный класс — DI-токен: сервис тестируется без БД.
 */
export abstract class PushRepository {
  /**
   * Сохраняет токен за пользователем. Токен, который был у другого аккаунта,
   * переходит к этому: на одном телефоне вошли другим аккаунтом.
   */
  abstract upsert(input: { userId: string; token: string; platform: PushPlatform }): Promise<void>;
  /** Удаляет токен, если он принадлежит пользователю. */
  abstract removeForUser(userId: string, token: string): Promise<void>;
  /** Удаляет токены, которые FCM признал недействительными. */
  abstract removeTokens(tokens: string[]): Promise<void>;
  /** Устройства активных пользователей: заблокированным пуши не отправляются. */
  abstract devicesOfActiveUsers(userIds: string[]): Promise<PushDeviceRecord[]>;
}

@Injectable()
export class PrismaPushRepository extends PushRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async upsert(input: { userId: string; token: string; platform: PushPlatform }): Promise<void> {
    const now = new Date();
    await this.prisma.db.pushDevice.upsert({
      where: { token: input.token },
      create: { ...input, lastSeenAt: now },
      update: { userId: input.userId, platform: input.platform, lastSeenAt: now },
    });
  }

  async removeForUser(userId: string, token: string): Promise<void> {
    await this.prisma.db.pushDevice.deleteMany({ where: { userId, token } });
  }

  async removeTokens(tokens: string[]): Promise<void> {
    if (tokens.length === 0) {
      return;
    }
    await this.prisma.db.pushDevice.deleteMany({ where: { token: { in: tokens } } });
  }

  async devicesOfActiveUsers(userIds: string[]): Promise<PushDeviceRecord[]> {
    if (userIds.length === 0) {
      return [];
    }
    return this.prisma.db.pushDevice.findMany({
      where: {
        userId: { in: userIds },
        user: { status: UserStatus.ACTIVE, archivedAt: null },
      },
      select: { token: true, platform: true },
    });
  }
}
