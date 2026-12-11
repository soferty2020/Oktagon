import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  CLIENT_ERROR_SOURCES,
  ERROR_GROUP_STATUSES,
  ERROR_SOURCES,
  type ErrorGroupStatus,
  type ErrorSource,
} from '@octagon/contracts';

/**
 * Отчёт клиента об ошибке (#252, ADR-0026).
 *
 * Пределы здесь шире, чем хранится: длинное сообщение обрезается сервисом, а не
 * отвергается — иначе самая подробная ошибка терялась бы целиком.
 */
export class ClientErrorReportDto {
  @ApiProperty({ enum: CLIENT_ERROR_SOURCES })
  @IsIn(CLIENT_ERROR_SOURCES)
  source!: 'ADMIN' | 'MOBILE';

  @ApiPropertyOptional({ example: 'TypeError', maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  name?: string;

  @ApiProperty({ example: "Cannot read properties of undefined (reading 'id')", maxLength: 10000 })
  @IsString()
  @MinLength(1)
  @MaxLength(10000)
  message!: string;

  @ApiPropertyOptional({ maxLength: 60000 })
  @IsOptional()
  @IsString()
  @MaxLength(60000)
  stack?: string;

  @ApiPropertyOptional({ example: '/athletes/3f2a…', maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  url?: string;

  @ApiPropertyOptional({ example: '0.1.0-rc.1', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  release?: string;

  @ApiPropertyOptional({ example: 'android', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  platform?: string;

  @ApiPropertyOptional({
    description: 'Короткие метки (digest, screen): только строки, до 20 ключей',
    type: 'object',
    additionalProperties: { type: 'string' },
  })
  @IsOptional()
  @IsObject()
  context?: Record<string, string>;
}

export class ErrorGroupQueryDto {
  @ApiPropertyOptional({ enum: ERROR_GROUP_STATUSES })
  @IsOptional()
  @IsIn(ERROR_GROUP_STATUSES)
  status?: ErrorGroupStatus;

  @ApiPropertyOptional({ enum: ERROR_SOURCES })
  @IsOptional()
  @IsIn(ERROR_SOURCES)
  source?: ErrorSource;

  @ApiPropertyOptional({ description: 'Поиск по классу, сообщению и месту', maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 200, default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;

  @ApiPropertyOptional({ format: 'uuid', description: 'Курсор следующей страницы' })
  @IsOptional()
  @IsUUID()
  cursor?: string;
}

export class UpdateErrorGroupDto {
  @ApiProperty({ enum: ERROR_GROUP_STATUSES })
  @IsIn(ERROR_GROUP_STATUSES)
  status!: ErrorGroupStatus;
}
