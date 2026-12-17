import { createVerify, generateKeyPairSync } from 'node:crypto';

import type { ConfigService } from '@nestjs/config';
import type { AppEnvironment } from '@octagon/config';

import { FcmPushTransport, type PushMessage, signAssertion, toFcmMessage } from './fcm.transport';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const account = {
  projectId: 'octagon-club',
  clientEmail: 'push@octagon-club.iam.gserviceaccount.com',
  privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
};

const message: PushMessage = {
  title: 'Заголовок',
  body: 'Текст',
  data: { type: 'chat.message', conversationId: 'conv-1' },
  channel: 'chat',
  threadId: 'conv-1',
};

function configWith(value: unknown): ConfigService<AppEnvironment, true> {
  return { get: () => value } as unknown as ConfigService<AppEnvironment, true>;
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('FcmPushTransport (#279)', () => {
  let fetchMock: jest.SpyInstance;

  beforeEach(() => {
    fetchMock = jest.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    fetchMock.mockRestore();
  });

  it('подписывает JWT ключом сервисного аккаунта', () => {
    const jwt = signAssertion(account, 1_700_000_000);
    const [header, claims, signature] = jwt.split('.') as [string, string, string];

    expect(JSON.parse(Buffer.from(claims, 'base64url').toString())).toEqual({
      iss: account.clientEmail,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      iat: 1_700_000_000,
      exp: 1_700_003_600,
    });
    const verifier = createVerify('RSA-SHA256');
    verifier.update(`${header}.${claims}`);
    expect(verifier.verify(publicKey, Buffer.from(signature, 'base64url'))).toBe(true);
  });

  it('строит сообщение с каналом Android и группировкой iOS', () => {
    expect(toFcmMessage('token-a', message)).toEqual({
      token: 'token-a',
      notification: { title: 'Заголовок', body: 'Текст' },
      data: { type: 'chat.message', conversationId: 'conv-1' },
      android: { priority: 'HIGH', notification: { channel_id: 'chat', sound: 'default' } },
      apns: { payload: { aps: { sound: 'default', 'thread-id': 'conv-1' } } },
    });
  });

  it('без ключа выключен', () => {
    expect(new FcmPushTransport(configWith(undefined)).enabled).toBe(false);
  });

  it('получает токен доступа один раз и отправляет сообщение', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, { access_token: 'access-1', expires_in: 3600 }))
      .mockResolvedValueOnce(jsonResponse(200, { name: 'projects/octagon-club/messages/1' }))
      .mockResolvedValueOnce(jsonResponse(200, { name: 'projects/octagon-club/messages/2' }));
    const transport = new FcmPushTransport(configWith(account));

    await expect(transport.send('token-a', message)).resolves.toBe('sent');
    await expect(transport.send('token-b', message)).resolves.toBe('sent');

    expect(fetchMock).toHaveBeenCalledTimes(3);
    const [tokenUrl] = fetchMock.mock.calls[0] as [string];
    expect(tokenUrl).toBe('https://oauth2.googleapis.com/token');
    const [sendUrl, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(sendUrl).toBe('https://fcm.googleapis.com/v1/projects/octagon-club/messages:send');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer access-1');
    expect(JSON.parse(init.body as string)).toEqual({ message: toFcmMessage('token-a', message) });
  });

  it('UNREGISTERED — недействительный токен, а не сбой', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, { access_token: 'access-1', expires_in: 3600 }))
      .mockResolvedValueOnce(
        jsonResponse(404, {
          error: {
            status: 'NOT_FOUND',
            details: [
              {
                '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError',
                errorCode: 'UNREGISTERED',
              },
            ],
          },
        }),
      );

    await expect(new FcmPushTransport(configWith(account)).send('token-a', message)).resolves.toBe(
      'invalid-token',
    );
  });

  it('прочие ошибки FCM бросает', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, { access_token: 'access-1', expires_in: 3600 }))
      .mockResolvedValueOnce(
        jsonResponse(503, { error: { status: 'UNAVAILABLE', message: 'try later' } }),
      );

    await expect(
      new FcmPushTransport(configWith(account)).send('token-a', message),
    ).rejects.toThrow('FCM ответил 503: UNAVAILABLE try later');
  });
});
