import { Global, Module } from '@nestjs/common';

import { MailService, MailTransport, SmtpMailTransport } from './mail.service';

/** Почта (#240): глобальный модуль, письма нужны auth и в будущем уведомлениям. */
@Global()
@Module({
  providers: [
    MailService,
    SmtpMailTransport,
    { provide: MailTransport, useExisting: SmtpMailTransport },
  ],
  exports: [MailService],
})
export class MailModule {}
