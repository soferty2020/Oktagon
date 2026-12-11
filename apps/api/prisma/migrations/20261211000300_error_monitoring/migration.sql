-- Мониторинг ошибок (#252, ADR-0026).
--
-- Ошибки API и клиентов (админка, мобильное приложение) хранятся в своей БД:
-- группа по отпечатку со счётчиком и статусом, события — последние 50 на группу.
-- user_id и resolved_by_id без внешних ключей: журнал ошибок не должен ломаться
-- или исчезать вместе с аккаунтом.

CREATE TYPE "ErrorSource" AS ENUM ('API', 'ADMIN', 'MOBILE');
CREATE TYPE "ErrorGroupStatus" AS ENUM ('OPEN', 'RESOLVED', 'IGNORED');

CREATE TABLE "error_groups" (
    "id" UUID NOT NULL,
    "fingerprint" VARCHAR(64) NOT NULL,
    "source" "ErrorSource" NOT NULL,
    "status" "ErrorGroupStatus" NOT NULL DEFAULT 'OPEN',
    "name" VARCHAR(200) NOT NULL,
    "message" VARCHAR(2000) NOT NULL,
    "location" VARCHAR(500),
    "occurrences" INTEGER NOT NULL DEFAULT 1,
    "first_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_release" VARCHAR(100),
    "resolved_at" TIMESTAMP(3),
    "resolved_by_id" UUID,
    "alerted_at" TIMESTAMP(3),

    CONSTRAINT "error_groups_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "error_events" (
    "id" UUID NOT NULL,
    "group_id" UUID NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "message" VARCHAR(2000) NOT NULL,
    "stack" TEXT,
    "method" VARCHAR(10),
    "path" VARCHAR(500),
    "http_status" INTEGER,
    "request_id" VARCHAR(100),
    "user_id" UUID,
    "release" VARCHAR(100),
    "platform" VARCHAR(100),
    "user_agent" VARCHAR(500),
    "context_json" JSONB,

    CONSTRAINT "error_events_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "error_groups_fingerprint_key" ON "error_groups"("fingerprint");
CREATE INDEX "error_groups_status_last_seen_at_idx" ON "error_groups"("status", "last_seen_at");
CREATE INDEX "error_groups_source_last_seen_at_idx" ON "error_groups"("source", "last_seen_at");
CREATE INDEX "error_groups_last_seen_at_idx" ON "error_groups"("last_seen_at");
CREATE INDEX "error_events_group_id_occurred_at_idx" ON "error_events"("group_id", "occurred_at");

ALTER TABLE "error_events" ADD CONSTRAINT "error_events_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "error_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;
