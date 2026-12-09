import { AsyncLocalStorage } from 'node:async_hooks';

import {
  Global,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';

import { Prisma, PrismaClient } from '../../generated/prisma';

/**
 * Единственный экземпляр PrismaClient на приложение.
 *
 * Клиент создается лениво в onModuleInit, чтобы к этому моменту конфигурация
 * окружения уже была загружена и провалидирована (DATABASE_URL).
 */
@Global()
@Injectable()
export class PrismaService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);
  private client?: PrismaClient;

  /**
   * Транзакция текущего async-контекста (#170).
   *
   * Внутри `transaction()` геттер `db` отдаёт клиент транзакции, поэтому
   * репозитории и AuditService попадают в неё без передачи клиента через все
   * вызовы. Вне `transaction()` поведение прежнее.
   */
  private readonly transactions = new AsyncLocalStorage<Prisma.TransactionClient>();

  get db(): PrismaClient {
    const transaction = this.transactions.getStore();
    if (transaction) {
      // У клиента транзакции нет `$transaction`/`$connect`, остальное API то же.
      return transaction as unknown as PrismaClient;
    }
    if (!this.client) {
      this.client = new PrismaClient();
    }
    return this.client;
  }

  /**
   * Выполняет `fn` в одной транзакции БД.
   *
   * Вложенный вызов присоединяется к внешней транзакции, а не открывает
   * новую: так сервисы можно комбинировать, не думая, кто из них внешний.
   */
  async transaction<T>(fn: () => Promise<T>, options: { timeoutMs?: number } = {}): Promise<T> {
    if (this.transactions.getStore()) {
      return fn();
    }
    return this.db.$transaction((tx) => this.transactions.run(tx, fn), {
      timeout: options.timeoutMs ?? 10_000,
    });
  }

  async onModuleInit(): Promise<void> {
    try {
      await this.db.$connect();
      this.logger.log('PostgreSQL connection established');
    } catch (error) {
      this.logger.error(
        'PostgreSQL connection failed; API will report 503 on readiness checks',
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client) {
      await this.client.$disconnect();
      this.client = undefined;
    }
  }

  /** Проверка доступности БД для readiness-пробы. */
  async isReachable(): Promise<boolean> {
    try {
      await this.db.$queryRaw`SELECT 1`;
      return true;
    } catch (error) {
      this.logger.warn(
        `Database readiness probe failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
  }
}
