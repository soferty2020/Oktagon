# OCTAGON Club System

[![CI](https://github.com/soferty2020/Oktagon/actions/workflows/ci.yml/badge.svg)](https://github.com/soferty2020/Oktagon/actions/workflows/ci.yml)

Единая система управления клубом карате OCTAGON: backend API, web-админка и
мобильное приложение. Документация в `docs/` — источник истины (см. `AGENTS.md`).

## Структура монорепо

Каталоги соответствуют `docs/13-architecture.md`:

| Путь | Стек | Состояние |
| --- | --- | --- |
| `apps/api` | NestJS + Prisma + PostgreSQL | auth, identity, RBAC, филиалы, залы, тренеры, спортсмены, группы, расписание, посещаемость, финансы (оплаты, возвраты, должники, заморозки, сводка за месяц), новости и комментарии, чаты (групповые и личные) |
| `apps/admin` | Next.js 16 + React 19 + Tailwind 4 | вход, обзор, филиалы, группы, спортсмены, тренеры, пользователи, права и приглашения, расписание, посещаемость, финансы, новости, чаты |
| `apps/mobile` | Flutter 3.47 | эпик H закрыт (H1–H10), одно приложение для всех ролей. Участник: главная со статусом оплаты, расписание, посещаемость и отсутствия, новости, чаты, мероприятия и аттестации, привязка ребёнка по коду. Тренер: «Сегодня», календарь, ученики, журнал посещаемости. Владелец: обзор, спортсмены, расписание, финансы, заявки, аттестации, соревнования, отчёты. Вход, регистрация, код приглашения, восстановление пароля, отчёты об ошибках. Подробнее: `apps/mobile/README.md` |
| `packages/contracts` | TypeScript | доменные enum'ы, коды ошибок, контракты модулей |
| `packages/config` | TypeScript | схемы конфигурации |

План реализации и открытые решения: `docs/28-implementation-foundation.md`.
Требования к разделу «Настройки»: `docs/26-admin-settings.md`.
Запуск на локальной машине: `docs/27-local-development.md`.

## Требования

- Node.js ≥ 22
- pnpm 10 (`corepack enable pnpm`)
- PostgreSQL 16 (локально либо через `docker compose up -d postgres redis`)
- Redis (нужен для rate limiting auth-эндпоинтов)

Подробности запуска, включая portable-сборки без Docker: `docs/27-local-development.md`.

## Быстрый старт

```bash
pnpm install

# окружение backend
cp apps/api/.env.example apps/api/.env
# замените JWT_* секреты (минимум 32 символа) и DATABASE_URL

pnpm db:generate   # генерация Prisma Client
pnpm db:migrate    # применение миграций
pnpm db:seed       # permissions, первый суперадмин, филиал-заглушка

pnpm --filter @octagon/api start:dev
```

API: `http://localhost:3000/api/v1`
Swagger: `http://localhost:3000/api/v1/docs`

### Web-админка

```bash
cd apps/admin
cp .env.example .env.local   # API_BASE_URL указывает на backend
pnpm dev                     # http://localhost:3001
```

Админка обращается к API через свой прокси-маршрут, а токены держит в
`httpOnly`-cookie, поэтому backend не нужен CORS, а токен недоступен
JavaScript страницы. Типы API генерируются из `openapi.yaml`:
`pnpm --filter @octagon/admin api:types`.

### Health-check

| Endpoint | Назначение |
| --- | --- |
| `GET /api/v1/health` | liveness — процесс жив |
| `GET /api/v1/health/ready` | readiness — проверка PostgreSQL и Redis (503 при недоступности) |

### Аутентификация

| Endpoint | Назначение |
| --- | --- |
| `POST /api/v1/auth/login` | вход по email и паролю; отдает access- и refresh-токены и профиль |
| `POST /api/v1/auth/refresh` | обновление сессии с ротацией refresh-токена |
| `POST /api/v1/auth/logout` | отзыв refresh-токена |
| `GET /api/v1/me` | профиль и эффективные права (нужен `Authorization: Bearer <access>`) |
| `GET /api/v1/me/athletes` | спортсмены, связанные с аккаунтом |
| `POST /api/v1/users/invites` | пригласить пользователя (право `users.manage`); токен возвращается один раз |
| `GET /api/v1/users/invites` | действующие приглашения (право `users.manage`) |
| `POST /api/v1/auth/accept-invite` | принять приглашение: задать пароль и профиль |
| `GET /api/v1/users/{id}/permissions` | права пользователя: ролевые, выданные лично, итоговые |
| `POST /api/v1/users/{id}/permissions` | выдать индивидуальное право (право `permissions.manage`) |
| `DELETE /api/v1/users/{id}/permissions/{code}` | отозвать индивидуальное право |
| `GET/POST /api/v1/branches` | филиалы (права `branches.view` / `branches.manage`) |
| `GET/PATCH/DELETE /api/v1/branches/{id}` | филиал, изменение, архивирование |
| `GET/POST /api/v1/branches/{id}/halls` | залы филиала |
| `PATCH/DELETE /api/v1/halls/{id}` | изменение и архивирование зала |
| `GET/POST /api/v1/trainers` | тренеры; профиль может существовать без аккаунта |
| `GET/PATCH/DELETE /api/v1/trainers/{id}` | профиль тренера |
| `GET/POST /api/v1/athletes` | спортсмены: список ограничен scope, контакты — по праву |
| `GET/PATCH/DELETE /api/v1/athletes/{id}` | карточка спортсмена |
| `POST /api/v1/athletes/{id}/accounts` | связать аккаунт со спортсменом |
| `DELETE /api/v1/athletes/{id}/accounts/{userId}` | снять связь аккаунта |
| `GET/POST /api/v1/groups` | группы (список ограничен scope; права `groups.view` / `groups.edit`) |
| `GET /api/v1/groups/by-athlete/{athleteId}` | действующая группа спортсмена |
| `GET/PATCH/DELETE /api/v1/groups/{id}` | группа с филиалами, тренерами и составом |
| `POST/DELETE /api/v1/groups/{id}/branches[/{branchId}]` | привязка филиалов к группе |
| `POST/DELETE /api/v1/groups/{id}/trainers[/{trainerId}]` | назначение тренеров |
| `POST/DELETE /api/v1/groups/{id}/members[/{athleteId}]` | состав группы и завершение членства |
| `GET /api/v1/users` | список пользователей с фильтрами и пагинацией (право `users.manage`) |
| `GET/POST /api/v1/schedule-templates` | квартальные шаблоны расписания (право `schedule.view` / `schedule.edit`) |
| `POST /api/v1/schedule-templates/{id}/publish` | публикация: фиксирует слоты расписания |
| `POST /api/v1/schedule-templates/{id}/generate` | материализация занятий квартала (идемпотентно) |
| `POST/PATCH/DELETE /api/v1/schedule-templates/{id}/slots[/{slotId}]` | слоты: день недели, время, зал, тренер |
| `GET/POST /api/v1/training-sessions` | занятия за период; добавление вручную, в том числе задним числом |
| `PATCH /api/v1/training-sessions/{id}/move` | перенос занятия: шаблон не меняется (BR-009) |
| `POST /api/v1/training-sessions/{id}/cancel` | отмена занятия с причиной (право `schedule.cancel`) |
| `GET/PUT /api/v1/training-sessions/{id}/attendance` | журнал занятия: состав на дату и отметки |
| `DELETE /api/v1/training-sessions/{id}/attendance/{athleteId}` | снять отметку |
| `POST/DELETE /api/v1/training-sessions/{id}/attendance/planned-absence[/{athleteId}]` | предупреждение родителя об отсутствии (BR-008) |
| `GET /api/v1/attendance/summary` | сводка посещаемости группы за период |
| `GET /api/v1/athletes/{id}/membership-periods[/{year}/{month}]` | расчетные периоды и оплаты (право `payments.view`) |
| `PATCH /api/v1/membership-periods/{periodId}` | ожидаемая сумма и заметка периода |
| `POST /api/v1/membership-periods/{periodId}/fully-paid` | ручная отметка «оплачен полностью» (BR-003) |
| `POST /api/v1/membership-periods/{periodId}/payments` | внести оплату произвольной суммы (BR-002) |
| `PATCH/DELETE /api/v1/payments/{paymentId}` | изменить или отменить оплату |
| `GET /api/v1/debts` | должники за месяц с причиной освобождения (BR-004) |
| `GET/POST /api/v1/athletes/{id}/freezes` | заморозки спортсмена (BR-005) |
| `POST /api/v1/freezes/{freezeId}/close` | завершить заморозку |

## Проверки

```bash
pnpm lint        # Biome
pnpm typecheck
pnpm openapi:validate   # контракт не отстал от реализованных маршрутов
pnpm format:check
pnpm test        # unit-тесты
pnpm test:e2e    # API e2e без БД: контракт HTTP-ответов
pnpm test:e2e:db # API e2e на реальной БД (octagon_test, Redis)
pnpm build
```

Если среда запрещает вложенный запуск pnpm-скриптов, используйте
`scripts/verify.ps1` (Windows) или `scripts/ci-verify.sh` (Linux/macOS) — они
вызывают компилятор, тест-раннер и линтер напрямую и печатают сводку по шагам.

### Проверки на живом стенде

Требуют запущенного API (и, где указано, админки):

```bash
node scripts/check-acceptance.mjs http://127.0.0.1:3000/api/v1   # все 18 пунктов приемки
node scripts/check-admin.mjs                                     # экраны админки
node scripts/check-finance.mjs http://127.0.0.1:3000/api/v1      # финансы
node scripts/check-chats.mjs                                     # чаты
node scripts/check-backup.mjs                                    # восстановление из бэкапа
node scripts/backup-db.mjs                                       # снять дамп
```

Проверки входа в API ограничены по частоте (10 попыток в минуту на IP), поэтому
запускать их подряд не стоит: сработает защита от перебора, и вы получите 429.

PR не мержится при failed lint/test/build (`docs/16-testing.md`). Пайплайн —
`.github/workflows/ci.yml`: на push и pull request поднимаются PostgreSQL и
Redis, затем выполняются lint, typecheck, unit-тесты, сборка и e2e.

## Правила работы

- один issue = один логически завершенный результат;
- ветки `feat/<issue>-short-name`, `fix/<issue>-short-name`, `docs/<issue>-short-name`;
- изменения схемы БД — только миграциями;
- бизнес-логика и scope MVP не меняются без ADR (`docs/decisions/`);
- секреты не попадают в git.

## Релизы

История изменений — в [CHANGELOG.md](CHANGELOG.md). Текущий релиз-кандидат:
`v0.1.0-rc.1`. Типографика версии: `MAJOR.MINOR.PATCH[-rc.N]`.