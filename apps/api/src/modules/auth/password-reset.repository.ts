import { Injectable } from '@nestjs/common';

import { UserStatus } from '../../../generated/prisma';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * Хранение токенов сброса пароля (#240, ADR-0024).
 *
 * Абстрактный класс — DI-токен: сервис тестируется без БД.
 */
export abstract class PasswordResetRepository {
  /**
   * Выпускает токен: прежние неиспользованные токены пользователя гасятся,
   * действует только последняя ссылка.
   */
  abstract issue(input: { userId: string; tokenHash: string; expiresAt: Date }): Promise<void>;
  /**
   * Атомарно использует токен и задаёт новый пароль.
   *
   * Возвращает владельца или `null`, если токен неизвестен, истёк, уже
   * использован либо пользователь не активен. Внутри одной транзакции: два
   * одновременных запроса с одной ссылкой не сменят пароль дважды.
   */
  abstract consume(input: {
    tokenHash: string;
    passwordHash: string;
    now: Date;
  }): Promise<{ userId: string } | null>;
}

@Injectable()
export class PrismaPasswordResetRepository extends PasswordResetRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async issue(input: { userId: string; tokenHash: string; expiresAt: Date }): Promise<void> {
    await this.prisma.transaction(async () => {
      await this.prisma.db.passwordResetToken.updateMany({
        where: { userId: input.userId, usedAt: null },
        data: { usedAt: new Date() },
      });
      await this.prisma.db.passwordResetToken.create({ data: input });
    });
  }

  async consume(input: {
    tokenHash: string;
    passwordHash: string;
    now: Date;
  }): Promise<{ userId: string } | null> {
    return this.prisma.transaction(async () => {
      const token = await this.prisma.db.passwordResetToken.findUnique({
        where: { tokenHash: input.tokenHash },
        select: { id: true, userId: true },
      });
      if (!token) {
        return null;
      }

      // Условное обновление — защита от гонки: из двух параллельных запросов
      // строку получит только один, второй увидит count = 0.
      const used = await this.prisma.db.passwordResetToken.updateMany({
        where: { id: token.id, usedAt: null, expiresAt: { gt: input.now } },
        data: { usedAt: input.now },
      });
      if (used.count === 0) {
        return null;
      }

      const updated = await this.prisma.db.user.updateMany({
        where: { id: token.userId, status: UserStatus.ACTIVE, archivedAt: null },
        data: { passwordHash: input.passwordHash },
      });
      if (updated.count === 0) {
        // Заблокированный или архивный пользователь пароль по ссылке не меняет.
        // Отметка об использовании остаётся: ссылка всё равно одноразовая.
        return null;
      }

      return { userId: token.userId };
    });
  }
}
