import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { IdentityModule } from '../identity/identity.module';
import { ClientErrorsController, ErrorsController } from './error-monitoring.controller';
import { ErrorMonitoringService } from './error-monitoring.service';

/**
 * Мониторинг ошибок (#252, ADR-0026).
 *
 * `AuthModule` — ради `RateLimiterService` у публичного приёма, `IdentityModule` —
 * ради `SuperadminGuard`. Сервис экспортируется: его берёт `ApiExceptionFilter`,
 * который создаётся в `main.ts` вне DI.
 */
@Module({
  imports: [AuthModule, IdentityModule],
  controllers: [ClientErrorsController, ErrorsController],
  providers: [ErrorMonitoringService],
  exports: [ErrorMonitoringService],
})
export class ErrorMonitoringModule {}
