import { EnvironmentValidationError, loadEnvironment, resolveCorsOrigins } from './environment';

const VALID_SECRET = 'a'.repeat(40);

/** Минимум, чтобы окружение прошло валидацию. */
const validEnv = {
  DATABASE_URL: 'postgresql://octagon:octagon@localhost:5432/octagon',
  JWT_ACCESS_SECRET: VALID_SECRET,
  JWT_REFRESH_SECRET: VALID_SECRET,
};

describe('loadEnvironment', () => {
  it('fills defaults for a minimal valid environment', () => {
    const env = loadEnvironment({
      DATABASE_URL: 'postgresql://octagon:octagon@localhost:5432/octagon',
      JWT_ACCESS_SECRET: VALID_SECRET,
      JWT_REFRESH_SECRET: VALID_SECRET,
    });

    expect(env.NODE_ENV).toBe('local');
    expect(env.PORT).toBe(3000);
    expect(env.API_PREFIX).toBe('api/v1');
    expect(env.CLUB_TIMEZONE).toBe('Asia/Almaty');
  });

  it('reports every problem at once, one per field', () => {
    // короткий JWT_ACCESS_SECRET + отсутствующие refresh-секрет и DATABASE_URL
    try {
      loadEnvironment({ JWT_ACCESS_SECRET: 'short' });
      throw new Error('expected loadEnvironment to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(EnvironmentValidationError);
      expect((error as EnvironmentValidationError).problems).toEqual([
        'JWT_ACCESS_SECRET must be at least 32 characters',
        'JWT_REFRESH_SECRET is required',
        'DATABASE_URL is required',
      ]);
    }
  });

  it('rejects a non-IANA time zone', () => {
    expect(() =>
      loadEnvironment({
        DATABASE_URL: 'postgresql://localhost:5432/octagon',
        JWT_ACCESS_SECRET: VALID_SECRET,
        JWT_REFRESH_SECRET: VALID_SECRET,
        CLUB_TIMEZONE: 'Mars/Olympus',
      }),
    ).toThrow(EnvironmentValidationError);
  });

  it('rejects non-positive numeric settings', () => {
    expect(() =>
      loadEnvironment({
        DATABASE_URL: 'postgresql://localhost:5432/octagon',
        JWT_ACCESS_SECRET: VALID_SECRET,
        JWT_REFRESH_SECRET: VALID_SECRET,
        PORT: '0',
      }),
    ).toThrow(EnvironmentValidationError);
  });

  it('требует явный список источников вне local', () => {
    // CORS с cookie и «любым» источником означал бы, что сторонний сайт
    // обращается к API от имени вошедшего пользователя (docs/15-security.md).
    // Поэтому staging и production без списка не поднимаются вовсе.
    expect(() => loadEnvironment({ ...validEnv, NODE_ENV: 'production' })).toThrow(
      EnvironmentValidationError,
    );
    expect(() => loadEnvironment({ ...validEnv, NODE_ENV: 'staging' })).toThrow(
      EnvironmentValidationError,
    );

    const env = loadEnvironment({
      ...validEnv,
      NODE_ENV: 'production',
      CORS_ORIGINS: 'https://admin.octagon.kz',
    });
    expect(env.NODE_ENV).toBe('production');
  });

  it('локально список не обязателен', () => {
    const env = loadEnvironment(validEnv);

    expect(env.NODE_ENV).toBe('local');
    expect(env.CORS_ORIGINS).toBeUndefined();
  });
});

describe('API_DOCS_ENABLED (#178)', () => {
  const production = { ...validEnv, NODE_ENV: 'production', CORS_ORIGINS: 'https://admin.example' };

  it('в production Swagger по умолчанию выключен', () => {
    expect(loadEnvironment(production).API_DOCS_ENABLED).toBe(false);
  });

  it('в local и staging по умолчанию включён', () => {
    expect(loadEnvironment(validEnv).API_DOCS_ENABLED).toBe(true);
    expect(loadEnvironment({ ...production, NODE_ENV: 'staging' }).API_DOCS_ENABLED).toBe(true);
  });

  it('явное значение переопределяет умолчание', () => {
    expect(loadEnvironment({ ...production, API_DOCS_ENABLED: 'true' }).API_DOCS_ENABLED).toBe(
      true,
    );
    expect(loadEnvironment({ ...validEnv, API_DOCS_ENABLED: '0' }).API_DOCS_ENABLED).toBe(false);
  });

  it('непонятное значение — ошибка конфигурации, а не молчаливое умолчание', () => {
    expect(() => loadEnvironment({ ...validEnv, API_DOCS_ENABLED: 'yes' })).toThrow(
      EnvironmentValidationError,
    );
  });
});

describe('resolveCorsOrigins', () => {
  it('локально разрешает любой источник: админка ходит с разных портов', () => {
    // localhost:3001 и 127.0.0.1:3001 для браузера — разные источники, и
    // требовать список на машине разработчика было бы неудобно.
    expect(resolveCorsOrigins({ NODE_ENV: 'local' })).toBe(true);
    expect(resolveCorsOrigins({ NODE_ENV: 'test' })).toBe(true);
  });

  it('разбирает список источников', () => {
    expect(
      resolveCorsOrigins({
        NODE_ENV: 'production',
        CORS_ORIGINS: 'https://admin.octagon.kz, https://octagon.kz',
      }),
    ).toEqual(['https://admin.octagon.kz', 'https://octagon.kz']);
  });

  it('без списка в production не разрешает никого', () => {
    // Пустой список безопаснее «любого источника»: cross-origin запросов не
    // будет, и API останется доступен только своим же origin.
    expect(resolveCorsOrigins({ NODE_ENV: 'production' })).toEqual([]);
    expect(resolveCorsOrigins({ NODE_ENV: 'production', CORS_ORIGINS: '  ,  ' })).toEqual([]);
  });

  it('заданный список действует и локально', () => {
    expect(
      resolveCorsOrigins({ NODE_ENV: 'local', CORS_ORIGINS: 'http://localhost:3001' }),
    ).toEqual(['http://localhost:3001']);
  });

  describe('почта и сброс пароля (#240)', () => {
    it('без SMTP письма выключены, срок ссылки по умолчанию 60 минут', () => {
      const env = loadEnvironment(validEnv);
      expect(env.SMTP_URL).toBeUndefined();
      expect(env.PASSWORD_RESET_TTL_MINUTES).toBe(60);
    });

    it('требует MAIL_FROM вместе с SMTP_URL и проверяет схему адресов', () => {
      expect(() =>
        loadEnvironment({ ...validEnv, SMTP_URL: 'smtps://u:p@smtp.example.com:465' }),
      ).toThrow(/MAIL_FROM is required/);
      expect(() => loadEnvironment({ ...validEnv, SMTP_URL: 'mail.example.com' })).toThrow(
        /SMTP_URL must start/,
      );
      expect(() => loadEnvironment({ ...validEnv, PUBLIC_ADMIN_URL: 'admin.example.com' })).toThrow(
        /PUBLIC_ADMIN_URL must start/,
      );
    });

    it('ERROR_ALERT_EMAILS: список адресов через запятую, по умолчанию пусто', () => {
      expect(loadEnvironment(validEnv).ERROR_ALERT_EMAILS).toEqual([]);
      expect(
        loadEnvironment({ ...validEnv, ERROR_ALERT_EMAILS: ' a@example.com, ,b@example.com ' })
          .ERROR_ALERT_EMAILS,
      ).toEqual(['a@example.com', 'b@example.com']);
    });

    it('убирает завершающий слеш у PUBLIC_ADMIN_URL', () => {
      const env = loadEnvironment({
        ...validEnv,
        SMTP_URL: 'smtp://smtp.example.com:587',
        MAIL_FROM: 'OCTAGON <no-reply@example.com>',
        PUBLIC_ADMIN_URL: 'https://admin.example.com/',
      });
      expect(env.PUBLIC_ADMIN_URL).toBe('https://admin.example.com');
      expect(env.MAIL_FROM).toBe('OCTAGON <no-reply@example.com>');
    });
  });
  describe('пуш-уведомления (#279)', () => {
    const key = {
      type: 'service_account',
      project_id: 'octagon-club',
      client_email: 'push@octagon-club.iam.gserviceaccount.com',
      private_key: '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n',
    };
    const expected = {
      projectId: 'octagon-club',
      clientEmail: 'push@octagon-club.iam.gserviceaccount.com',
      privateKey: key.private_key,
    };

    it('без ключа пуши выключены', () => {
      expect(loadEnvironment(validEnv).FCM_SERVICE_ACCOUNT).toBeUndefined();
    });

    it('принимает ключ как JSON и как base64', () => {
      const json = JSON.stringify(key);
      expect(
        loadEnvironment({ ...validEnv, FCM_SERVICE_ACCOUNT_JSON: json }).FCM_SERVICE_ACCOUNT,
      ).toEqual(expected);
      expect(
        loadEnvironment({
          ...validEnv,
          FCM_SERVICE_ACCOUNT_JSON: Buffer.from(json).toString('base64'),
        }).FCM_SERVICE_ACCOUNT,
      ).toEqual(expected);
    });

    it('отклоняет испорченный ключ, не показывая его содержимое', () => {
      expect(() => loadEnvironment({ ...validEnv, FCM_SERVICE_ACCOUNT_JSON: '{oops' })).toThrow(
        /FCM_SERVICE_ACCOUNT_JSON must be/,
      );
      expect(() =>
        loadEnvironment({
          ...validEnv,
          FCM_SERVICE_ACCOUNT_JSON: JSON.stringify({ ...key, private_key: 'secret' }),
        }),
      ).toThrow(/must contain project_id/);
    });
  });
});
