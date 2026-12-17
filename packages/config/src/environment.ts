/**
 * Не-секретные схемы конфигурации (docs/13-architecture.md: packages/config).
 *
 * Секреты не хранятся в репозитории (docs/15-security.md) — здесь только
 * имена переменных окружения, значения по умолчанию и валидация формы.
 */

export const NodeEnv = {
  LOCAL: 'local',
  TEST: 'test',
  STAGING: 'staging',
  PRODUCTION: 'production',
} as const;
export type NodeEnv = (typeof NodeEnv)[keyof typeof NodeEnv];

export const NODE_ENVS: readonly NodeEnv[] = Object.values(NodeEnv);

export interface AppEnvironment {
  NODE_ENV: NodeEnv;
  PORT: number;
  API_PREFIX: string;
  /** Локальная timezone клуба; хранится в конфигурации (docs/08-database.md). */
  CLUB_TIMEZONE: string;
  DATABASE_URL: string;
  /**
   * Разрешенные источники запросов (CORS), через запятую.
   *
   * `credentials: true` означает, что браузер шлет cookie админки. Принимать при
   * этом `Origin` от кого угодно нельзя: любой сторонний сайт смог бы обращаться
   * к API от имени вошедшего пользователя. Поэтому список явный, а в
   * `production` он обязателен — см. `resolveCorsOrigins`.
   */
  CORS_ORIGINS?: string;
  /**
   * Redis: rate limiting auth-эндпоинтов (docs/15-security.md) и кэш/очереди.
   * Не задан — readiness не проверяет Redis (docs/14-infrastructure.md).
   */
  REDIS_URL?: string;
  JWT_ACCESS_SECRET: string;
  JWT_ACCESS_TTL_SECONDS: number;
  JWT_REFRESH_SECRET: string;
  JWT_REFRESH_TTL_SECONDS: number;
  AUTH_RATE_LIMIT_TTL_SECONDS: number;
  AUTH_RATE_LIMIT_MAX: number;
  INVITE_TTL_HOURS: number;
  /** Срок жизни ссылки сброса пароля, минуты (#240, ADR-0024). */
  PASSWORD_RESET_TTL_MINUTES: number;
  /**
   * SMTP для писем (#240): `smtps://user:pass@smtp.example.com:465` или
   * `smtp://…:587`. Не задан — письма не отправляются; в local/test ссылка
   * сброса пишется в лог, чтобы локально можно было пройти сценарий целиком.
   */
  SMTP_URL?: string;
  /** Адрес отправителя писем, например `OCTAGON <no-reply@example.com>`. */
  MAIL_FROM?: string;
  /**
   * Публичный адрес админки без завершающего `/`: из него строятся ссылки в
   * письмах (страница `/reset-password`). Родители открывают её тоже.
   */
  PUBLIC_ADMIN_URL?: string;
  /**
   * Кому писать о новых и вернувшихся ошибках (#252, ADR-0026): адреса через
   * запятую. Пусто — оповещений нет, ошибки только копятся в разделе «Ошибки».
   * Письма уходят через тот же SMTP, что и сброс пароля.
   */
  ERROR_ALERT_EMAILS: string[];
  /**
   * Ключ сервисного аккаунта Firebase для пуш-уведомлений (#279, ADR-0028).
   *
   * В переменной `FCM_SERVICE_ACCOUNT_JSON` — содержимое JSON-файла ключа как
   * есть (одной строкой) или в base64. Не задан — пуши выключены, остальное
   * работает как раньше.
   */
  FCM_SERVICE_ACCOUNT?: FcmServiceAccount;
  /**
   * Каталог загруженных файлов (фотографии новостей, #70).
   *
   * В контейнере — том `/data/uploads`; локально — `./uploads`.
   */
  UPLOAD_DIR?: string;
  /**
   * Swagger UI (`/docs`) и `/openapi.json` (#178).
   *
   * По умолчанию включены везде, кроме production: на боевом стенде полная
   * карта API с примерами помогает только тому, кто ищет, куда постучаться.
   * Явное `true`/`false` переопределяет умолчание в любом окружении.
   */
  API_DOCS_ENABLED: boolean;
  LOG_LEVEL: string;
}

/** Поля ключа сервисного аккаунта, нужные для FCM HTTP v1 (ADR-0028). */
export interface FcmServiceAccount {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

export type RawEnvironment = Record<string, string | undefined>;

export class EnvironmentValidationError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Invalid environment configuration:\n- ${problems.join('\n- ')}`);
    this.name = 'EnvironmentValidationError';
  }
}

/** Значения по умолчанию для локальной разработки (не секреты). */
export const ENVIRONMENT_DEFAULTS = {
  NODE_ENV: NodeEnv.LOCAL,
  PORT: 3000,
  API_PREFIX: 'api/v1',
  CLUB_TIMEZONE: 'Asia/Almaty',
  JWT_ACCESS_TTL_SECONDS: 900,
  JWT_REFRESH_TTL_SECONDS: 1_209_600,
  AUTH_RATE_LIMIT_TTL_SECONDS: 60,
  AUTH_RATE_LIMIT_MAX: 10,
  INVITE_TTL_HOURS: 72,
  PASSWORD_RESET_TTL_MINUTES: 60,
  UPLOAD_DIR: './uploads',
  LOG_LEVEL: 'info',
} as const;

function parsePositiveInt(
  raw: string | undefined,
  fallback: number | undefined,
  name: string,
  problems: string[],
): number {
  if (raw === undefined || raw === '') {
    if (fallback === undefined) {
      problems.push(`${name} is required`);
      return 0;
    }
    return fallback;
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    problems.push(`${name} must be a positive integer, got "${raw}"`);
    return 0;
  }
  return parsed;
}

function parseBoolean(
  raw: string | undefined,
  fallback: boolean,
  name: string,
  problems: string[],
): boolean {
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const value = raw.trim().toLowerCase();
  if (value === 'true' || value === '1') {
    return true;
  }
  if (value === 'false' || value === '0') {
    return false;
  }
  problems.push(`${name} must be true or false, got "${raw}"`);
  return fallback;
}

function optionalString(raw: string | undefined): string | undefined {
  const value = raw?.trim();
  return value ? value : undefined;
}

function requireString(raw: string | undefined, name: string, problems: string[]): string {
  if (raw === undefined || raw.trim() === '') {
    problems.push(`${name} is required`);
    return '';
  }
  return raw;
}

/**
 * Валидирует и нормализует переменные окружения. Бросает
 * EnvironmentValidationError со списком всех проблем сразу.
 */
export function loadEnvironment(raw: RawEnvironment = process.env): AppEnvironment {
  const problems: string[] = [];

  const nodeEnvRaw = raw.NODE_ENV ?? ENVIRONMENT_DEFAULTS.NODE_ENV;
  if (!NODE_ENVS.includes(nodeEnvRaw as NodeEnv)) {
    problems.push(`NODE_ENV must be one of ${NODE_ENVS.join(', ')}, got "${nodeEnvRaw}"`);
  }

  const jwtAccessSecret = raw.JWT_ACCESS_SECRET ?? '';
  const jwtRefreshSecret = raw.JWT_REFRESH_SECRET ?? '';
  if (jwtAccessSecret === '') {
    problems.push('JWT_ACCESS_SECRET is required');
  } else if (jwtAccessSecret.length < 32) {
    problems.push('JWT_ACCESS_SECRET must be at least 32 characters');
  }
  if (jwtRefreshSecret === '') {
    problems.push('JWT_REFRESH_SECRET is required');
  } else if (jwtRefreshSecret.length < 32) {
    problems.push('JWT_REFRESH_SECRET must be at least 32 characters');
  }

  const clubTimezone = raw.CLUB_TIMEZONE ?? ENVIRONMENT_DEFAULTS.CLUB_TIMEZONE;
  if (!isValidTimeZone(clubTimezone)) {
    problems.push(`CLUB_TIMEZONE is not a valid IANA time zone, got "${clubTimezone}"`);
  }

  const corsOrigins = raw.CORS_ORIGINS?.trim();
  if ((nodeEnvRaw === NodeEnv.PRODUCTION || nodeEnvRaw === NodeEnv.STAGING) && !corsOrigins) {
    // В staging и production источник обязан быть задан явно. Разрешить все
    // источники с cookie — это CSRF-подобная дыра: сторонний сайт обращался бы к
    // API от имени вошедшего пользователя. Лучше не стартовать, чем стартовать
    // так. Staging не исключение: на нем те же данные и тот же API.
    problems.push(
      'CORS_ORIGINS is required outside local: перечислите домены админки через запятую',
    );
  }

  const env: AppEnvironment = {
    NODE_ENV: nodeEnvRaw as NodeEnv,
    PORT: parsePositiveInt(raw.PORT, ENVIRONMENT_DEFAULTS.PORT, 'PORT', problems),
    API_PREFIX: raw.API_PREFIX ?? ENVIRONMENT_DEFAULTS.API_PREFIX,
    CLUB_TIMEZONE: clubTimezone,
    DATABASE_URL: requireString(raw.DATABASE_URL, 'DATABASE_URL', problems),
    CORS_ORIGINS: corsOrigins,
    REDIS_URL: raw.REDIS_URL,
    JWT_ACCESS_SECRET: jwtAccessSecret,
    JWT_ACCESS_TTL_SECONDS: parsePositiveInt(
      raw.JWT_ACCESS_TTL_SECONDS,
      ENVIRONMENT_DEFAULTS.JWT_ACCESS_TTL_SECONDS,
      'JWT_ACCESS_TTL_SECONDS',
      problems,
    ),
    JWT_REFRESH_SECRET: jwtRefreshSecret,
    JWT_REFRESH_TTL_SECONDS: parsePositiveInt(
      raw.JWT_REFRESH_TTL_SECONDS,
      ENVIRONMENT_DEFAULTS.JWT_REFRESH_TTL_SECONDS,
      'JWT_REFRESH_TTL_SECONDS',
      problems,
    ),
    AUTH_RATE_LIMIT_TTL_SECONDS: parsePositiveInt(
      raw.AUTH_RATE_LIMIT_TTL_SECONDS,
      ENVIRONMENT_DEFAULTS.AUTH_RATE_LIMIT_TTL_SECONDS,
      'AUTH_RATE_LIMIT_TTL_SECONDS',
      problems,
    ),
    AUTH_RATE_LIMIT_MAX: parsePositiveInt(
      raw.AUTH_RATE_LIMIT_MAX,
      ENVIRONMENT_DEFAULTS.AUTH_RATE_LIMIT_MAX,
      'AUTH_RATE_LIMIT_MAX',
      problems,
    ),
    INVITE_TTL_HOURS: parsePositiveInt(
      raw.INVITE_TTL_HOURS,
      ENVIRONMENT_DEFAULTS.INVITE_TTL_HOURS,
      'INVITE_TTL_HOURS',
      problems,
    ),
    PASSWORD_RESET_TTL_MINUTES: parsePositiveInt(
      raw.PASSWORD_RESET_TTL_MINUTES,
      ENVIRONMENT_DEFAULTS.PASSWORD_RESET_TTL_MINUTES,
      'PASSWORD_RESET_TTL_MINUTES',
      problems,
    ),
    SMTP_URL: optionalString(raw.SMTP_URL),
    MAIL_FROM: optionalString(raw.MAIL_FROM),
    PUBLIC_ADMIN_URL: optionalString(raw.PUBLIC_ADMIN_URL)?.replace(/\/+$/, ''),
    ERROR_ALERT_EMAILS: (raw.ERROR_ALERT_EMAILS ?? '')
      .split(',')
      .map((email) => email.trim())
      .filter((email) => email.length > 0),
    API_DOCS_ENABLED: parseBoolean(
      raw.API_DOCS_ENABLED,
      nodeEnvRaw !== NodeEnv.PRODUCTION,
      'API_DOCS_ENABLED',
      problems,
    ),
    LOG_LEVEL: raw.LOG_LEVEL ?? ENVIRONMENT_DEFAULTS.LOG_LEVEL,
  };

  const smtpUrl = optionalString(raw.SMTP_URL);
  if (smtpUrl && !/^smtps?:\/\//.test(smtpUrl)) {
    problems.push('SMTP_URL must start with smtp:// or smtps://');
  }
  if (smtpUrl && !optionalString(raw.MAIL_FROM)) {
    problems.push('MAIL_FROM is required when SMTP_URL is set');
  }
  const fcmRaw = optionalString(raw.FCM_SERVICE_ACCOUNT_JSON);
  if (fcmRaw) {
    env.FCM_SERVICE_ACCOUNT = parseFcmServiceAccount(fcmRaw, problems);
  }
  const adminUrl = optionalString(raw.PUBLIC_ADMIN_URL);
  if (adminUrl && !/^https?:\/\//.test(adminUrl)) {
    problems.push('PUBLIC_ADMIN_URL must start with http:// or https://');
  }

  if (problems.length > 0) {
    throw new EnvironmentValidationError(problems);
  }

  return env;
}

/**
 * Разбирает ключ сервисного аккаунта: JSON как есть или в base64 (так его проще
 * положить в env-файл одной строкой). Значения ключа в сообщения об ошибках не
 * попадают: это секрет.
 */
function parseFcmServiceAccount(value: string, problems: string[]): FcmServiceAccount | undefined {
  const text = value.startsWith('{') ? value : Buffer.from(value, 'base64').toString('utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    problems.push('FCM_SERVICE_ACCOUNT_JSON must be a service account JSON key or its base64');
    return undefined;
  }
  const record = (parsed ?? {}) as Record<string, unknown>;
  const projectId = record.project_id;
  const clientEmail = record.client_email;
  const privateKey = record.private_key;
  if (
    typeof projectId !== 'string' ||
    typeof clientEmail !== 'string' ||
    typeof privateKey !== 'string' ||
    !projectId ||
    !clientEmail ||
    !privateKey.includes('PRIVATE KEY')
  ) {
    problems.push('FCM_SERVICE_ACCOUNT_JSON must contain project_id, client_email and private_key');
    return undefined;
  }
  return { projectId, clientEmail, privateKey };
}

function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/**
 * Источники, которым разрешено обращаться к API из браузера.
 *
 * `true` означает «принимать любой источник» и допустимо **только** в local и
 * test: там админка ходит с разных портов и хостов (`localhost` и `127.0.0.1` для
 * браузера — разные источники), и требовать список было бы неудобно.
 *
 * В staging и production возвращается явный список. Пустой список означает, что
 * cross-origin запросов не будет вовсе: это безопаснее, чем принять чужой
 * источник с cookie (docs/15-security.md, «HTTPS only in production»).
 */
export function resolveCorsOrigins(
  env: Pick<AppEnvironment, 'NODE_ENV' | 'CORS_ORIGINS'>,
): true | string[] {
  const isLocal = env.NODE_ENV === NodeEnv.LOCAL || env.NODE_ENV === NodeEnv.TEST;
  if (isLocal && !env.CORS_ORIGINS) {
    return true;
  }

  return (env.CORS_ORIGINS ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin !== '');
}
