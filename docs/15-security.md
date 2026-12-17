# 15. Security

- HTTPS only in production;
- password hashing;
- short-lived access tokens;
- refresh token rotation recommended;
- backend RBAC + permissions + resource scope;
- rate limiting auth endpoints;
- audit log;
- no secrets in repository;
- least privilege for DB/storage credentials;
- financial endpoints separately protected;
- input validation on all API boundaries;
- file upload type/size validation when media is introduced.

Privacy:
контактные данные спортсменов/родителей доступны только сотрудникам с соответствующим правом.

## Состояние проверки

Security review проведен на коммите `6521694` (эпик J). Ниже — по каждому пункту,
чтобы при следующей проверке не начинать с нуля.

| Требование | Где реализовано | Проверка |
|---|---|---|
| HTTPS only in production | `SecurityHeadersMiddleware` (HSTS в production) | `security-headers.middleware.spec.ts` |
| Password hashing | Argon2id, параметры OWASP (`password.service.ts`, ADR-0004) | `password.service.spec.ts` |
| Short-lived access tokens | `JWT_ACCESS_TTL_SECONDS=900` | `token.service.spec.ts` |
| Refresh token rotation | ротация + отзыв всех токенов при повторном использовании; повтор ротированного токена в течение 30 с (`REFRESH_REUSE_GRACE_MS`) выдаёт новую пару без отзыва — параллельные обновления одного клиента (#169) | `auth.service.spec.ts`, `auth-refresh.db-e2e-spec.ts` |
| RBAC + permissions + scope | `PermissionsGuard`, `ResourceScopeService`; у каждого маршрута право или явная пометка `@AuthenticatedOnly`/`@Public` (ADR-0018); статус пользователя проверяет `AuthGuard` | `permissions.guard.spec.ts`, `identity.test.ts`, `route-access.spec.ts`, `route-access.db-e2e-spec.ts` |
| Swagger не публикуется в production | `API_DOCS_ENABLED` (по умолчанию `false` в production), `main.ts` | `environment.test.ts` |
| Rate limiting auth | вход (IP и email), приглашение, обновление сессии, регистрация (IP; отказы «адрес занят» — 5 в сутки с IP, ADR-0019) | `auth.service.spec.ts` |
| Восстановление пароля | одноразовый токен (хеш в БД, 60 мин), ответ не раскрывает аккаунт, лимиты по IP и 3 письма в час на адрес, отзыв всех сессий после смены (ADR-0024) | `password-reset.service.spec.ts`, `password-reset.db-e2e-spec.ts` |
| Audit log | `AuditService`, контекст запроса с автором | `audit-context.interceptor.spec.ts` |
| No secrets in repository | только `.env.example`; секреты не коммитятся | `git ls-files` |
| Input validation on boundaries | `ValidationPipe` c `whitelist` и `forbidNonWhitelisted` | e2e |
| Financial endpoints separately protected | `payments.view` / `payments.edit` (BR-010) | `check-acceptance.mjs` |
| Settings only for SUPERADMIN | `SuperadminGuard` по роли, grants не делегируют | `settings.db-e2e-spec.ts` (403 для STAFF и MEMBER) |
| Audit нельзя изменить | нет эндпоинтов изменения и удаления | `settings.db-e2e-spec.ts` (PATCH/DELETE → 404) |
| Персональные данные в журнале замаскированы | `redact` в `AuditService.listForView` | `settings.db-e2e-spec.ts` («•••» вместо телефона) |
| Справочник поясов неизменяем | только `GET /belt-grades` | `settings.db-e2e-spec.ts` (POST/DELETE → 404) |
| Секретов в ответах настроек нет | контракт `ClubProfileView` | `settings.db-e2e-spec.ts` (точный набор полей) |
| Загрузка фото проверяется | тип по сигнатуре файла (JPEG/PNG/WebP), а не по присланному `mimetype`; расширение из настоящего типа; размер; лимит 3 фото под блокировкой новости (#176); лимит nginx | `news-images.service.spec.ts`, `news-images.db-e2e-spec.ts` |
| Фото ребёнка только для вошедших | файл отдаёт `GET /athletes/:id/photo` под `AuthGuard`, не публичный `/media`; `Cache-Control: private`; менять может только связанный аккаунт, чужой ребёнок — 404; тип по сигнатуре; при обезличивании файл удаляется (ADR-0027) | `athlete-photo.service.spec.ts`, `athlete-photo.db-e2e-spec.ts`, `athletes.service.spec.ts` |
| Согласие на обработку ПДн в заявке | `consent` обязателен в `CreateTrialRequestDto`; дата и редакция пишутся в заявку | `trial-requests.service.spec.ts` |
| Удаление ПДн | `POST /athletes/:id/erase` — обезличивание, история остаётся | `athletes.service.spec.ts` |
| Блокировка аккаунта | `PATCH /users/:id/status`, отзыв всех refresh-токенов | `identity.service.spec.ts` |
| Мониторинг ошибок без ПДн из запроса | тело и query не сохраняются, у URL клиента отбрасываются query и hash, контекст — только короткие строки; приём `POST /client-errors` с лимитом 30/мин с IP; раздел только SUPERADMIN (ADR-0026) | `error-fingerprint.spec.ts`, `error-monitoring.service.spec.ts`, `error-monitoring.db-e2e-spec.ts` |
| Пуш-уведомления | ключ FCM только в env (`FCM_SERVICE_ACCOUNT_JSON`), в ошибки не попадает; токен устройства всегда записывается за вызывающим, удалить можно только свой; заблокированным пуши не уходят; текст пуша проходит через Google/Apple (ADR-0028) | `push.service.spec.ts`, `fcm.transport.spec.ts`, `push.db-e2e-spec.ts` |
| Ретенция | `infra/scripts/octagon-retention.sh`: аудит 365 дней, финальные заявки 180, закрытые группы ошибок 90 | cron 1-го числа |

**Найдено и исправлено при проверке:**

1. **CORS принимал любой источник вместе с cookie.** `origin: true` +
   `credentials: true` означало, что сторонний сайт может обращаться к API от
   имени вошедшего пользователя: браузер приложил бы httpOnly-cookie админки.
   Теперь источники берутся из `CORS_ORIGINS`, а в `staging` и `production`
   список обязателен — без него приложение не стартует. В `local` и `test`
   разрешен любой источник: админка ходит с разных портов и хостов.
2. **У `/auth/refresh` не было ограничения частоты.** Refresh-токен — секрет, и
   без лимита его можно перебирать; при совпадении отзывались бы токены
   владельца. Лимит добавлен, ключ отдельный от входа, чтобы обычная работа не
   выбивала пользователя из системы.
3. **Заголовков безопасности не было вовсе.** Добавлен
   `SecurityHeadersMiddleware`: `nosniff`, `X-Frame-Options: DENY`,
   `Referrer-Policy: no-referrer`, `Cross-Origin-Resource-Policy: same-site` и
   HSTS в production. Реализация без внешней зависимости: набор для JSON-API
   фиксированный. При появлении отдачи HTML (например, вложений) стоит
   пересмотреть в пользу проверенной библиотеки.
4. **Лимиты читались из `process.env` напрямую.** Опечатка в переменной давала
   `NaN`, и защита молча снималась. Теперь значения берутся из валидированного
   конфига (`packages/config`), который проверяет их при старте.

**Осталось проверить (требует окружения):**

- `npm audit` по зависимостям: нужен доступ к реестру;
- HTTPS, сертификаты и reverse proxy: проверяются на staging;
- права учетной записи БД (least privilege): зависят от площадки;
- CSP и заголовки для страниц админки: отдельное приложение Next.js.

