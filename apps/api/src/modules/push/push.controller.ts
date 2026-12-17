import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiNoContentResponse, ApiOperation, ApiTags } from '@nestjs/swagger';

import { AuthGuard, CurrentUser, type AuthenticatedUser } from '../../shared/auth-stub';
import { PermissionsGuard } from '../../shared/permissions.guard';
import { AuthenticatedOnly } from '../../shared/route-access';
import { RegisterPushDeviceDto, RemovePushDeviceDto } from './push.dto';
import { PushService } from './push.service';

/**
 * Устройства для пуш-уведомлений (#279, ADR-0028).
 *
 * Пользователь управляет только своими устройствами, поэтому права не нужны:
 * токен всегда записывается за вызывающим.
 */
@ApiTags('push')
@ApiBearerAuth()
@UseGuards(AuthGuard, PermissionsGuard)
@AuthenticatedOnly('свои устройства: токен записывается за вызывающим (ADR-0028)')
@Controller('push-devices')
export class PushController {
  constructor(private readonly push: PushService) {}

  @Post()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Зарегистрировать устройство для пуш-уведомлений' })
  @ApiNoContentResponse({ description: 'Устройство сохранено за текущим пользователем' })
  async register(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RegisterPushDeviceDto,
  ): Promise<void> {
    await this.push.registerDevice(user.id, dto);
  }

  @Post('remove')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Удалить устройство (перед выходом из аккаунта)' })
  @ApiNoContentResponse({ description: 'Устройство удалено или его не было' })
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RemovePushDeviceDto,
  ): Promise<void> {
    await this.push.removeDevice(user.id, dto.token);
  }
}
