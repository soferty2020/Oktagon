import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import type {
  ErrorGroupDetails,
  ErrorGroupPage,
  ErrorGroupView,
  ErrorSummary,
} from '@octagon/contracts';

import { AccessTokenVerifier } from '../../shared/access-token.verifier';
import { AuthGuard, CurrentUser, type AuthenticatedUser } from '../../shared/auth-stub';
import { clientIp } from '../../shared/client-ip';
import { Public } from '../../shared/route-access';
import { SuperadminGuard } from '../../shared/superadmin.guard';
import {
  ClientErrorReportDto,
  ErrorGroupQueryDto,
  UpdateErrorGroupDto,
} from './error-monitoring.dto';
import { ErrorMonitoringService } from './error-monitoring.service';

/**
 * Приём ошибок клиентов (#252, ADR-0026).
 *
 * Без обязательного входа: ошибка может случиться на экране входа или у
 * пользователя с истёкшей сессией. Если токен есть и действителен, отчёт
 * привязывается к пользователю; недействительный токен не мешает приёму.
 */
@ApiTags('client-errors')
@Public('отчёт об ошибке клиента (ADR-0026): лимит по IP и обрезка полей в сервисе')
@Controller('client-errors')
export class ClientErrorsController {
  constructor(
    private readonly monitoring: ErrorMonitoringService,
    private readonly verifier: AccessTokenVerifier,
  ) {}

  @Post()
  @HttpCode(202)
  @ApiOperation({ summary: 'Сообщить об ошибке клиента (админка, мобильное приложение)' })
  @ApiAcceptedResponse({ description: 'Отчёт принят' })
  async report(@Body() dto: ClientErrorReportDto, @Req() request: Request): Promise<{ ok: true }> {
    await this.monitoring.captureClientError(dto, {
      ip: clientIp(request),
      userId: await this.optionalUserId(request),
      userAgent: request.headers['user-agent'] ?? null,
    });
    return { ok: true };
  }

  private async optionalUserId(request: Request): Promise<string | null> {
    const header = request.headers.authorization;
    if (!header?.toLowerCase().startsWith('bearer ')) {
      return null;
    }
    const payload = await this.verifier.verify(header.slice('bearer '.length).trim());
    return payload?.sub ?? null;
  }
}

/**
 * Раздел «Ошибки» админки (#252, ADR-0026).
 *
 * Только суперадминистратор, как журнал действий: в стеках и путях видно
 * устройство системы, а в событиях — кто из пользователей столкнулся с ошибкой.
 */
@ApiTags('errors')
@ApiBearerAuth()
@UseGuards(AuthGuard, SuperadminGuard)
@Controller('errors')
export class ErrorsController {
  constructor(private readonly monitoring: ErrorMonitoringService) {}

  @Get()
  @ApiOperation({ summary: 'Группы ошибок: последние сверху, фильтры по статусу и источнику' })
  @ApiOkResponse({ description: 'Страница групп и курсор следующей' })
  list(@Query() query: ErrorGroupQueryDto): Promise<ErrorGroupPage> {
    return this.monitoring.list(query);
  }

  @Get('summary')
  @ApiOperation({ summary: 'Сводка: открытые группы и события за сутки' })
  summary(): Promise<ErrorSummary> {
    return this.monitoring.summary();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Группа ошибки с последними событиями' })
  get(@Param('id', ParseUUIDPipe) id: string): Promise<ErrorGroupDetails> {
    return this.monitoring.get(id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Сменить статус группы: OPEN, RESOLVED, IGNORED' })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateErrorGroupDto,
  ): Promise<ErrorGroupView> {
    return this.monitoring.updateStatus(id, dto.status, user.id);
  }
}
