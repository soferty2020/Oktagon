import { Test } from '@nestjs/testing';

import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma';
import { AuditService } from '../src/modules/audit/audit.service';
import { FinanceService } from '../src/modules/finance/finance.service';

/**
 * Финансовые операции под конкуренцией (#170).
 *
 * Проверка лимитов, вставка, пересчёт итогов периода и аудит идут в одной
 * транзакции с блокировкой периода. Без этого параллельные возвраты вместе
 * превышали оплату, а итоги периода расходились с суммой транзакций.
 */
describe('Финансы: транзакции и блокировка периода (db e2e)', () => {
  let prisma: PrismaService;
  let finance: FinanceService;
  let audit: AuditService;

  let adminId: string;
  let athleteId: string;
  const stamp = Date.now();
  let month = 0;

  /** Новый период на отдельный месяц: тесты не делят состояние. */
  async function newPeriod(): Promise<string> {
    month += 1;
    const period = await prisma.db.membershipPeriod.create({
      data: { athleteId, year: 2001, month, expectedAmount: 1000 },
      select: { id: true },
    });
    return period.id;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    await moduleRef.init();

    prisma = moduleRef.get(PrismaService);
    finance = moduleRef.get(FinanceService);
    audit = moduleRef.get(AuditService);

    const admin = await prisma.db.user.create({
      data: {
        email: `fin-concurrency-${stamp}@example.com`,
        firstName: 'E2E',
        lastName: 'Finance',
        role: 'SUPERADMIN',
        status: 'ACTIVE',
      },
      select: { id: true },
    });
    adminId = admin.id;

    const athlete = await prisma.db.athlete.create({
      data: { firstName: 'Конкуренция', lastName: `Финансы ${stamp}`, status: 'ACTIVE' },
      select: { id: true },
    });
    athleteId = athlete.id;
  }, 60_000);

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    const movements = await prisma.db.paymentTransaction.findMany({
      where: { athleteId },
      select: { id: true },
    });
    await prisma.db.auditLog.deleteMany({
      where: { entityId: { in: movements.map((movement) => movement.id) } },
    });
    // Возвраты ссылаются на оплаты: сначала они.
    await prisma.db.paymentTransaction.deleteMany({ where: { athleteId, kind: 'REFUND' } });
    await prisma.db.paymentTransaction.deleteMany({ where: { athleteId } });
    await prisma.db.membershipPeriod.deleteMany({ where: { athleteId } });
    await prisma.db.athlete.deleteMany({ where: { id: athleteId } });
    await prisma.db.user.deleteMany({ where: { id: adminId } });
    await prisma.onModuleDestroy();
  });

  it('параллельные возвраты по одной оплате не превышают её сумму', async () => {
    const periodId = await newPeriod();
    await finance.recordPayment(adminId, periodId, { amount: 1000 });
    const payment = await prisma.db.paymentTransaction.findFirstOrThrow({
      where: { membershipPeriodId: periodId, kind: 'PAYMENT' },
    });

    const results = await Promise.allSettled([
      finance.refundPayment(adminId, periodId, { amount: 700, paymentId: payment.id }),
      finance.refundPayment(adminId, periodId, { amount: 700, paymentId: payment.id }),
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((result) => result.status === 'rejected');
    expect((rejected as PromiseRejectedResult).reason).toMatchObject({
      code: 'REFUND_EXCEEDS_PAYMENT',
    });

    const refunds = await prisma.db.paymentTransaction.findMany({
      where: { membershipPeriodId: periodId, kind: 'REFUND' },
    });
    expect(refunds).toHaveLength(1);
  });

  it('после параллельных оплат итоги периода равны сумме транзакций', async () => {
    const periodId = await newPeriod();

    await Promise.all(
      Array.from({ length: 5 }, () => finance.recordPayment(adminId, periodId, { amount: 100 })),
    );

    const period = await prisma.db.membershipPeriod.findUniqueOrThrow({ where: { id: periodId } });
    expect(Number(period.paidAmount)).toBe(500);

    const sum = await prisma.db.paymentTransaction.aggregate({
      where: { membershipPeriodId: periodId, kind: 'PAYMENT' },
      _sum: { amount: true },
    });
    expect(Number(sum._sum.amount)).toBe(500);
  });

  it('сбой записи аудита откатывает оплату целиком', async () => {
    const periodId = await newPeriod();
    jest.spyOn(audit, 'record').mockRejectedValueOnce(new Error('audit down'));

    await expect(finance.recordPayment(adminId, periodId, { amount: 300 })).rejects.toThrow(
      'audit down',
    );

    const payments = await prisma.db.paymentTransaction.count({
      where: { membershipPeriodId: periodId },
    });
    expect(payments).toBe(0);

    const period = await prisma.db.membershipPeriod.findUniqueOrThrow({ where: { id: periodId } });
    expect(Number(period.paidAmount)).toBe(0);
  });

  it('аудит оплаты пишется вместе с оплатой', async () => {
    const periodId = await newPeriod();

    await finance.recordPayment(adminId, periodId, { amount: 250 });

    const payment = await prisma.db.paymentTransaction.findFirstOrThrow({
      where: { membershipPeriodId: periodId },
    });
    const entry = await prisma.db.auditLog.findFirst({
      where: { entityId: payment.id, action: 'finance.payment_recorded' },
    });
    expect(entry).not.toBeNull();
  });
});
