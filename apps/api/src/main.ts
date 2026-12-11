import { mkdir } from 'node:fs/promises';

import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { SwaggerModule } from '@nestjs/swagger';
import type { NextFunction, Request, Response } from 'express';
import { NodeEnv, resolveCorsOrigins, type AppEnvironment } from '@octagon/config';

import { AppModule } from './app.module';
import { ErrorMonitoringService } from './modules/error-monitoring';
import { buildOpenApiDocument } from './openapi';
import { ApiExceptionFilter, SecurityHeadersMiddleware } from './shared';

async function bootstrap(): Promise<void> {
  const logger = new Logger('Bootstrap');
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: false });
  const config = app.get(ConfigService<AppEnvironment, true>);

  const apiPrefix = config.get('API_PREFIX', { infer: true });
  const port = config.get('PORT', { infer: true });

  app.setGlobalPrefix(apiPrefix);

  // Один доверенный прокси — nginx (#49, SEC-04). Без trust proxy Express
  // игнорирует X-Forwarded-For, и rate limiting видел бы IP контейнера nginx у
  // всех клиентов. С ним `request.ip` — адрес клиента, а не подставленный
  // заголовок: nginx перезаписывает X-Forwarded-For ($remote_addr).
  app.set('trust proxy', 1);

  // Фотографии новостей (#70): файлы лежат в томе, наружу отдаются по /media/.
  // Каталог создаётся на старте: без него первая загрузка падала бы с ENOENT.
  const uploadDir = config.get('UPLOAD_DIR', { infer: true }) ?? './uploads';
  await mkdir(uploadDir, { recursive: true });

  // Раздача только того, что загружал сервис новостей (#56, SEC-18): имя —
  // UUID и расширение из белого списка. Иначе статика отдавала бы любой файл,
  // попавший в каталог, включая случайно скопированный.
  // Проверка регистрируется ДО статики: иначе express.static отдал бы файл
  // раньше, чем мы до него доберёмся.
  const mediaFile = /^\/news\/[0-9a-f-]{36}\.(jpg|png|webp)$/i;
  app.use('/media', (request: Request, response: Response, next: NextFunction) => {
    if (!mediaFile.test(request.path)) {
      response.status(404).end();
      return;
    }
    next();
  });
  app.useStaticAssets(uploadDir, {
    prefix: '/media/',
    setHeaders: (response) => {
      // Тип фиксирован расширением, а не угадывается браузером.
      response.setHeader('X-Content-Type-Options', 'nosniff');
      response.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    },
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
    }),
  );
  // Фильтр создаётся вне DI, поэтому мониторинг ошибок (#252, ADR-0026)
  // передаётся ему явно: 5xx записываются в раздел «Ошибки» админки.
  app.useGlobalFilters(new ApiExceptionFilter(app.get(ErrorMonitoringService)));
  // Интерсепторы зарегистрированы в AppModule через APP_INTERCEPTOR: контексту
  // запроса нужен DI. Порядок — requestId, затем контекст аудита.
  //
  // CORS: список источников приходит из конфигурации. `origin: true` вместе с
  // `credentials: true` означало бы, что любой сторонний сайт обращается к API с
  // cookie админки (docs/15-security.md). В production список обязателен, это
  // проверяет валидация окружения при старте.
  app.enableCors({
    origin: resolveCorsOrigins({
      NODE_ENV: config.get('NODE_ENV', { infer: true }),
      CORS_ORIGINS: config.get('CORS_ORIGINS', { infer: true }),
    }),
    credentials: true,
  });
  // Заголовки безопасности на все ответы. HSTS включается только в production:
  // в local и staging браузер работает по HTTP, и заголовок лишь мешал бы.
  const isProduction = config.get('NODE_ENV', { infer: true }) === NodeEnv.PRODUCTION;
  const securityHeaders = new SecurityHeadersMiddleware(isProduction);
  app.use(securityHeaders.use.bind(securityHeaders));
  app.enableShutdownHooks();

  // Описание API живёт в `openapi.ts`: тот же документ пишет генератор снапшота.
  // Дублировать его здесь значило бы получить снапшот, который врёт.
  //
  // В production Swagger по умолчанию не публикуется (#178): контракт лежит в
  // репозитории (`openapi.yaml`), а на боевом стенде интерактивная карта API
  // нужна только тому, кто её изучает снаружи. Включить — `API_DOCS_ENABLED=true`.
  if (config.get('API_DOCS_ENABLED', { infer: true })) {
    const document = buildOpenApiDocument(app);
    SwaggerModule.setup(`${apiPrefix}/docs`, app, document, {
      jsonDocumentUrl: `${apiPrefix}/openapi.json`,
    });
  } else {
    logger.log('Swagger UI и openapi.json отключены (API_DOCS_ENABLED=false)');
  }

  await app.listen(port);
  logger.log(`OCTAGON API listening on http://localhost:${port}/${apiPrefix}`);
}

void bootstrap();
