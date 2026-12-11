import { Controller, Get, type INestApplication, Param, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { AppModule } from '../src/app.module';
import { TokenService } from '../src/modules/auth/token.service';
import { ErrorMonitoringService } from '../src/modules/error-monitoring';
import { PrismaService } from '../src/prisma';
import { ApiExceptionFilter } from '../src/shared';
import { Public } from '../src/shared/route-access';

const stamp = Date.now();

/** Маршрут только для теста: падает с 500, чтобы проверить запись ошибки API. */
@Public('тестовый маршрут, только в e2e')
@Controller('e2e-boom')
class BoomController {
  @Get(':id')
  boom(@Param('id') id: string): never {
    throw new TypeError(`E2E-${stamp} boom for ${id}`);
  }
}

/**
 * Мониторинг ошибок (#252, ADR-0026): от падения API и отчёта клиента до
 * разбора в админке. Проверяем запись, группировку, регрессию и доступ.
 */
describe('Мониторинг ошибок (db e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adminToken: string;
  let staffToken: string;
  const userIds: string[] = [];

  let tokens: TokenService;

  /**
   * Токен выпускается напрямую, без `/auth/login`: вход ограничен 10 попытками в
   * минуту с IP, и в общем прогоне db-e2e лишние входы упирались бы в лимит.
   */
  const createUser = async (role: 'SUPERADMIN' | 'STAFF'): Promise<string> => {
    const user = await prisma.db.user.create({
      data: {
        email: `errors-${role.toLowerCase()}-${stamp}@example.com`,
        firstName: 'E2E',
        lastName: 'Errors',
        role,
        status: 'ACTIVE',
        scopeAllGroups: true,
      },
      select: { id: true, email: true },
    });
    userIds.push(user.id);
    const issued = await tokens.issueAccessToken({ sub: user.id, email: user.email, role });
    return issued.token;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [BoomController],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    app.useGlobalFilters(new ApiExceptionFilter(moduleRef.get(ErrorMonitoringService)));
    await app.init();

    prisma = moduleRef.get(PrismaService);
    tokens = moduleRef.get(TokenService);
    adminToken = await createUser('SUPERADMIN');
    staffToken = await createUser('STAFF');
  }, 60_000);

  afterAll(async () => {
    await prisma.db.errorGroup.deleteMany({ where: { message: { contains: `E2E-${stamp}` } } });
    await prisma.db.auditLog.deleteMany({ where: { actorUserId: { in: userIds } } });
    await prisma.db.refreshToken.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.db.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  /** Запись идёт без ожидания ответа: ждём, пока событие появится. */
  const waitForGroup = async (contains: string, occurrences = 1) => {
    for (let attempt = 0; attempt < 50; attempt++) {
      const group = await prisma.db.errorGroup.findFirst({
        where: { message: { contains } },
        include: { events: true },
      });
      if (group && group.occurrences >= occurrences && group.events.length >= occurrences) {
        return group;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`группа «${contains}» не появилась`);
  };

  it('500 в API записывается с шаблоном маршрута; одинаковые ошибки — одна группа', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/e2e-boom/3f2a1b4c-1111-2222-3333-444455556666?token=secret')
      .set('x-request-id', `e2e-${stamp}`)
      .expect(500);
    await request(app.getHttpServer())
      .get('/api/v1/e2e-boom/9c1b1b4c-1111-2222-3333-444455556666')
      .expect(500);

    const group = await waitForGroup(`E2E-${stamp} boom`, 2);
    expect(group.source).toBe('API');
    expect(group.name).toBe('TypeError');
    expect(group.location).toBe('GET /api/v1/e2e-boom/:id');
    expect(group.occurrences).toBe(2);

    const first = group.events.find((event) => event.requestId === `e2e-${stamp}`);
    expect(first?.path).toBe('/api/v1/e2e-boom/3f2a1b4c-1111-2222-3333-444455556666');
    expect(first?.httpStatus).toBe(500);
    expect(first?.stack).toContain('TypeError');
  });

  it('клиент присылает ошибку без входа; с токеном она привязана к пользователю', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/client-errors')
      .send({
        source: 'MOBILE',
        name: 'StateError',
        message: `E2E-${stamp} client`,
        url: '/home?child=Иванов',
        release: '0.1.0',
        platform: 'android',
        context: { screen: 'home' },
      })
      .expect(202);

    await request(app.getHttpServer())
      .post('/api/v1/client-errors')
      .set('authorization', `Bearer ${staffToken}`)
      .send({ source: 'MOBILE', name: 'StateError', message: `E2E-${stamp} client`, url: '/home' })
      .expect(202);

    // Недействительный токен не мешает приёму.
    await request(app.getHttpServer())
      .post('/api/v1/client-errors')
      .set('authorization', 'Bearer broken')
      .send({ source: 'ADMIN', message: `E2E-${stamp} other` })
      .expect(202);

    const group = await waitForGroup(`E2E-${stamp} client`, 2);
    expect(group.source).toBe('MOBILE');
    expect(group.location).toBe('/home');
    expect(group.events.map((event) => event.userId)).toEqual(
      expect.arrayContaining([null, userIds[1]]),
    );
    expect(group.events.find((event) => event.platform === 'android')?.contextJson).toEqual({
      screen: 'home',
    });
  });

  it('отчёт клиента валидируется: источник API и пустое сообщение отвергаются', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/client-errors')
      .send({ source: 'API', message: 'x' })
      .expect(400);
    await request(app.getHttpServer())
      .post('/api/v1/client-errors')
      .send({ source: 'ADMIN', message: '' })
      .expect(400);
  });

  it('раздел доступен только суперадминистратору', async () => {
    await request(app.getHttpServer()).get('/api/v1/errors').expect(401);
    await request(app.getHttpServer())
      .get('/api/v1/errors')
      .set('authorization', `Bearer ${staffToken}`)
      .expect(403);
  });

  it('список, карточка, смена статуса с аудитом и регрессия', async () => {
    const server = app.getHttpServer();
    const auth = { authorization: `Bearer ${adminToken}` };

    const list = await request(server)
      .get('/api/v1/errors')
      .query({ q: `E2E-${stamp}`, source: 'MOBILE', status: 'OPEN' })
      .set(auth)
      .expect(200);
    expect(list.body.total).toBe(1);
    const id = list.body.items[0].id as string;

    const summary = await request(server).get('/api/v1/errors/summary').set(auth).expect(200);
    expect(summary.body.open).toBeGreaterThanOrEqual(1);

    const details = await request(server).get(`/api/v1/errors/${id}`).set(auth).expect(200);
    expect(details.body.events).toHaveLength(2);
    expect(
      details.body.events.find((event: { user: unknown }) => event.user !== null).user.email,
    ).toBe(`errors-staff-${stamp}@example.com`);

    const resolved = await request(server)
      .patch(`/api/v1/errors/${id}`)
      .set(auth)
      .send({ status: 'RESOLVED' })
      .expect(200);
    expect(resolved.body.status).toBe('RESOLVED');
    expect(resolved.body.resolvedAt).not.toBeNull();

    const audit = await prisma.db.auditLog.findFirst({
      where: { action: 'error_group.status_changed', entityId: id },
    });
    expect(audit?.actorUserId).toBe(userIds[0]);

    await request(server)
      .patch(`/api/v1/errors/${id}`)
      .set(auth)
      .send({ status: 'DONE' })
      .expect(400);

    // Ошибка повторилась — группа снова открыта.
    await request(server)
      .post('/api/v1/client-errors')
      .send({ source: 'MOBILE', name: 'StateError', message: `E2E-${stamp} client`, url: '/home' })
      .expect(202);
    const reopened = await waitForGroup(`E2E-${stamp} client`, 3);
    expect(reopened.status).toBe('OPEN');
    expect(reopened.resolvedAt).toBeNull();

    await request(server)
      .get('/api/v1/errors/3f2a1b4c-1111-2222-3333-444455556666')
      .set(auth)
      .expect(404);
  });
});
