-- #247: основной зал спортсмена (ADR-0016) заполнялся только вручную в карточке.
-- Спортсменам с действующей группой и пустым залом проставляется зал группы.
-- Заполненный зал не трогается: его выбрали осознанно.
UPDATE "athletes" AS a
SET "hall_id" = g."hall_id",
    "updated_at" = NOW()
FROM "group_memberships" AS m
JOIN "groups" AS g ON g."id" = m."group_id"
WHERE m."athlete_id" = a."id"
  AND m."state" = 'ACTIVE'
  AND a."hall_id" IS NULL
  AND g."hall_id" IS NOT NULL;
