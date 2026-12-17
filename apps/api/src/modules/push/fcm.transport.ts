import { createSign } from 'node:crypto';

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppEnvironment, FcmServiceAccount } from '@octagon/config';
import type { PushChannel } from '@octagon/contracts';

/** Уведомление в том виде, в каком его видит пользователь. */
export interface PushMessage {
  title: string;
  body: string;
  /** Данные для приложения: тип уведомления и идентификаторы. Только строки (FCM). */
  data: Record<string, string>;
  /** Канал Android: пользователь может отключить, например, только чаты. */
  channel: PushChannel;
  /** Группировка уведомлений одного диалога в шторке iOS. */
  threadId?: string;
}

/**
 * Итог отправки на одно устройство. `invalid-token` — приложение удалено или
 * токен устарел: устройство нужно забыть.
 */
export type PushSendResult = 'sent' | 'invalid-token';

/** Транспорт пушей. Абстрактный класс — DI-токен: в тестах подменяется. */
export abstract class PushTransport {
  abstract get enabled(): boolean;
  /** Бросает при сбое, который не говорит о недействительности токена. */
  abstract send(token: string, message: PushMessage): Promise<PushSendResult>;
}

const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
/** Токен доступа обновляется заранее, чтобы не истёк посреди отправки. */
const TOKEN_REFRESH_MARGIN_MS = 5 * 60 * 1000;

/** Коды FCM, после которых токен устройства бесполезен. */
const INVALID_TOKEN_CODES = new Set(['UNREGISTERED', 'SENDER_ID_MISMATCH']);

/**
 * Firebase Cloud Messaging, HTTP v1 API (ADR-0028).
 *
 * Без `firebase-admin`: из всего SDK нужны вход сервисного аккаунта (JWT,
 * подписанный его ключом, меняется на токен доступа) и один POST. Это несколько
 * десятков строк против большого дерева зависимостей.
 */
@Injectable()
export class FcmPushTransport extends PushTransport {
  private readonly logger = new Logger(FcmPushTransport.name);
  private readonly account: FcmServiceAccount | undefined;
  private accessToken: { value: string; expiresAt: number } | null = null;

  constructor(config: ConfigService<AppEnvironment, true>) {
    super();
    this.account = config.get('FCM_SERVICE_ACCOUNT', { infer: true });
  }

  get enabled(): boolean {
    return this.account !== undefined;
  }

  async send(token: string, message: PushMessage): Promise<PushSendResult> {
    if (!this.account) {
      throw new Error('FCM_SERVICE_ACCOUNT_JSON не задан');
    }

    const response = await fetch(
      `https://fcm.googleapis.com/v1/projects/${this.account.projectId}/messages:send`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${await this.getAccessToken(this.account)}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ message: toFcmMessage(token, message) }),
      },
    );

    if (response.ok) {
      return 'sent';
    }

    const payload = (await response.json().catch(() => null)) as FcmErrorPayload | null;
    const codes = (payload?.error?.details ?? [])
      .map((detail) => detail.errorCode)
      .filter((code): code is string => typeof code === 'string');
    if (codes.some((code) => INVALID_TOKEN_CODES.has(code))) {
      return 'invalid-token';
    }
    if (response.status === 401) {
      // Токен доступа отозван раньше срока: следующий вызов получит новый.
      this.accessToken = null;
    }
    throw new Error(
      `FCM ответил ${response.status}: ${payload?.error?.status ?? ''} ${payload?.error?.message ?? ''}`.trim(),
    );
  }

  private async getAccessToken(account: FcmServiceAccount): Promise<string> {
    const now = Date.now();
    if (this.accessToken && this.accessToken.expiresAt - TOKEN_REFRESH_MARGIN_MS > now) {
      return this.accessToken.value;
    }

    const response = await fetch(OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: signAssertion(account, Math.floor(now / 1000)),
      }),
    });
    const payload = (await response.json().catch(() => null)) as {
      access_token?: string;
      expires_in?: number;
      error?: string;
    } | null;
    if (!response.ok || !payload?.access_token) {
      // Ответ Google не содержит секретов, но и ключ здесь не логируется.
      this.logger.error(
        `Не удалось получить токен доступа FCM: ${payload?.error ?? response.status}`,
      );
      throw new Error('Не удалось получить токен доступа FCM');
    }

    this.accessToken = {
      value: payload.access_token,
      expiresAt: now + (payload.expires_in ?? 3600) * 1000,
    };
    return payload.access_token;
  }
}

interface FcmErrorPayload {
  error?: {
    status?: string;
    message?: string;
    details?: Array<{ errorCode?: unknown }>;
  };
}

/** JWT для обмена на токен доступа (OAuth 2.0 для сервисных аккаунтов Google). */
export function signAssertion(account: FcmServiceAccount, issuedAt: number): string {
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64url(
    JSON.stringify({
      iss: account.clientEmail,
      scope: FCM_SCOPE,
      aud: OAUTH_TOKEN_URL,
      iat: issuedAt,
      exp: issuedAt + 3600,
    }),
  );
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${claims}`);
  return `${header}.${claims}.${signer.sign(account.privateKey).toString('base64url')}`;
}

function base64url(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64url');
}

/** Сообщение FCM HTTP v1: общее уведомление и настройки платформ. */
export function toFcmMessage(token: string, message: PushMessage): Record<string, unknown> {
  return {
    token,
    notification: { title: message.title, body: message.body },
    data: message.data,
    android: {
      priority: 'HIGH',
      notification: { channel_id: message.channel, sound: 'default' },
    },
    apns: {
      payload: {
        aps: {
          sound: 'default',
          ...(message.threadId ? { 'thread-id': message.threadId } : {}),
        },
      },
    },
  };
}
