import { Global, Module } from '@nestjs/common';

import { IdentityModule } from '../identity/identity.module';
import { FcmPushTransport, PushTransport } from './fcm.transport';
import { PushController } from './push.controller';
import { PrismaPushRepository, PushRepository } from './push.repository';
import { PushService } from './push.service';

/**
 * Пуш-уведомления (#279, ADR-0028): глобальный модуль, уведомления шлют чат,
 * посещаемость и дальше другие модули.
 *
 * `IdentityModule` — для `PermissionsGuard` контроллера.
 */
@Global()
@Module({
  imports: [IdentityModule],
  controllers: [PushController],
  providers: [
    PushService,
    PrismaPushRepository,
    { provide: PushRepository, useExisting: PrismaPushRepository },
    FcmPushTransport,
    { provide: PushTransport, useExisting: FcmPushTransport },
  ],
  exports: [PushService],
})
export class PushModule {}
