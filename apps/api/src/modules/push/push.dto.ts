import { ApiProperty } from '@nestjs/swagger';
import { PushPlatform } from '@octagon/contracts';
import { IsIn, IsString, MaxLength, MinLength } from 'class-validator';

/** Регистрация устройства (#279, ADR-0028). */
export class RegisterPushDeviceDto {
  @ApiProperty({ description: 'Токен FCM устройства', maxLength: 4096 })
  @IsString()
  @MinLength(1)
  @MaxLength(4096)
  token!: string;

  @ApiProperty({ enum: Object.values(PushPlatform) })
  @IsIn(Object.values(PushPlatform))
  platform!: PushPlatform;
}

/** Удаление устройства перед выходом из аккаунта. */
export class RemovePushDeviceDto {
  @ApiProperty({ description: 'Токен FCM устройства', maxLength: 4096 })
  @IsString()
  @MinLength(1)
  @MaxLength(4096)
  token!: string;
}
