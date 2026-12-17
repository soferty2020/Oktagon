import {
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { ApiErrorCode, AthletePhotoView, MyAthleteProfile } from '@octagon/contracts';

import { ApiException } from '../../shared/api-exception';
import { AuthGuard, CurrentUser, type AuthenticatedUser } from '../../shared/auth-stub';
import { AuthenticatedOnly } from '../../shared/route-access';
import { MAX_IMAGE_BYTES, type UploadedImage } from '../news/news-images.service';
import { AthletePhotoService } from './athlete-photo.service';

/**
 * Профиль ребёнка и его фото для родителя (ADR-0027).
 *
 * Связь аккаунта со спортсменом проверяет сервис: чужой ребёнок — 404.
 */
@ApiTags('me')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@AuthenticatedOnly('свои дети: связь аккаунта со спортсменом проверяет AthletePhotoService')
@Controller('me/athletes')
export class MyAthleteProfileController {
  constructor(private readonly photos: AthletePhotoService) {}

  @Get(':athleteId')
  @ApiOperation({ summary: 'Профиль своего ребёнка: группа, тренеры, пояс, заморозка, фото' })
  @ApiOkResponse({ description: 'Профиль без заметок клуба, контактов и сумм' })
  profile(
    @CurrentUser() user: AuthenticatedUser,
    @Param('athleteId', ParseUUIDPipe) athleteId: string,
  ): Promise<MyAthleteProfile> {
    return this.photos.getProfile(user.id, athleteId);
  }

  /** Фото приходит multipart-полем `file`, до 5 МБ; тип проверяется по содержимому. */
  @Post(':athleteId/photo')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_IMAGE_BYTES } }))
  @ApiOperation({ summary: 'Поставить или заменить фото своего ребёнка' })
  @ApiCreatedResponse({ description: 'Фото сохранено, прежнее удалено' })
  upload(
    @CurrentUser() user: AuthenticatedUser,
    @Param('athleteId', ParseUUIDPipe) athleteId: string,
    @UploadedFile() file?: UploadedImage,
  ): Promise<AthletePhotoView> {
    if (!file) {
      throw new ApiException(
        'VALIDATION_FAILED' satisfies ApiErrorCode,
        'Файл не передан в поле file',
      );
    }
    return this.photos.upload(user.id, athleteId, file);
  }

  @Delete(':athleteId/photo')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Удалить фото своего ребёнка' })
  @ApiNoContentResponse({ description: 'Фото удалено' })
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('athleteId', ParseUUIDPipe) athleteId: string,
  ): Promise<void> {
    return this.photos.remove(user.id, athleteId);
  }
}

/**
 * Файл фото спортсмена (ADR-0027).
 *
 * Фото видят все вошедшие активные пользователи клуба: тренеру нужно узнать
 * ребёнка, другим родителям — увидеть, с кем ребёнок в группе. Публичным
 * `/media` фото ребёнка не отдаётся: ссылка не должна открываться без входа.
 */
@ApiTags('athletes')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@AuthenticatedOnly(
  'фото видит любой вошедший активный пользователь (ADR-0027); блокированных отсекает AuthGuard',
)
@Controller('athletes')
export class AthletePhotoController {
  constructor(private readonly photos: AthletePhotoService) {}

  @Get(':athleteId/photo')
  // Адрес меняется вместе с файлом (`?v=`), поэтому кешировать можно долго, но
  // только на устройстве: прокси между клиентом и API фото ребёнка не хранит.
  @Header('Cache-Control', 'private, max-age=2592000')
  @Header('X-Content-Type-Options', 'nosniff')
  @ApiOperation({ summary: 'Фото спортсмена' })
  @ApiOkResponse({ description: 'JPEG, PNG или WebP' })
  async photo(@Param('athleteId', ParseUUIDPipe) athleteId: string): Promise<StreamableFile> {
    const file = await this.photos.read(athleteId);
    return new StreamableFile(file.body, { type: file.contentType });
  }
}
