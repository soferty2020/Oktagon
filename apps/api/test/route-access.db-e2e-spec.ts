import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { AppModule } from '../src/app.module';
import { PasswordService } from '../src/modules/auth/password.service';
import { PrismaService } from '../src/prisma';
import { ApiExceptionFilter } from '../src/shared';

/**
 * Блокировка действует сразу и на маршрутах без `@RequirePermissions` (#174).
 *
 * Раньше статус проверял только PermissionsGuard, а маршруты «для любого
 * вошедшего» (`/me`, чаты, новости) пропускали заблокированного пользователя,
 * пока не истечёт его access-токен (до 15 минут).
 */
describe('Доступ к маршрутам: блокировка (db e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let userId: string;
  let accessToken: string;

  const password = 'E2E-Route-2026!';
  const email = `route-access-${Date.now()}@example.com`;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();

    prisma = moduleRef.get(PrismaService);
    const user = await prisma.db.user.create({
      data: {
        email,
        firstName: 'Route',
        lastName: 'Access',
        role: 'MEMBER',
        status: 'ACTIVE',
        passwordHash: await new PasswordService().hash(password),
      },
      select: { id: true },
    });
    userId = user.id;

    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);
    accessToken = login.body.accessToken as string;
  }, 60_000);

  afterAll(async () => {
    await prisma.db.refreshToken.deleteMany({ where: { userId } });
    await prisma.db.auditLog.deleteMany({ where: { actorUserId: userId } });
    await prisma.db.user.deleteMany({ where: { id: userId } });
    await app.close();
  });

  it('активный пользователь проходит на маршрут без прав', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/me')
      .set('authorization', `Bearer ${accessToken}`)
      .expect(200);
  });

  it('заблокированный получает USER_BLOCKED с ещё действующим access-токеном', async () => {
    await prisma.db.user.update({ where: { id: userId }, data: { status: 'BLOCKED' } });

    for (const path of [
      '/api/v1/me',
      '/api/v1/belt-grades',
      '/api/v1/conversations',
      '/api/v1/news',
    ]) {
      const response = await request(app.getHttpServer())
        .get(path)
        .set('authorization', `Bearer ${accessToken}`);

      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(response.body.code).toBe('USER_BLOCKED');
    }
  });
});
