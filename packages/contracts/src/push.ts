/**
 * Контракт пуш-уведомлений (#279, ADR-0028).
 *
 * Доставка — Firebase Cloud Messaging (HTTP v1) для Android и iOS. Приложение
 * регистрирует токен устройства после входа и удаляет его перед выходом.
 */

export const PushPlatform = {
  ANDROID: 'ANDROID',
  IOS: 'IOS',
} as const;
export type PushPlatform = (typeof PushPlatform)[keyof typeof PushPlatform];

/** Регистрация устройства: токен FCM и платформа. */
export interface RegisterPushDeviceInput {
  token: string;
  platform: PushPlatform;
}

/** Удаление устройства: перед выходом из аккаунта. */
export interface RemovePushDeviceInput {
  token: string;
}

/**
 * Тип уведомления: поле `type` в `data` пуша. По нему приложение решает, какой
 * экран открыть по нажатию.
 */
export const PushNotificationType = {
  /** Новое сообщение в диалоге; в `data` есть `conversationId` и `messageId`. */
  CHAT_MESSAGE: 'chat.message',
  /** Родитель предупредил об отсутствии; в `data` есть `sessionId` и `athleteId`. */
  PLANNED_ABSENCE: 'attendance.planned_absence',
} as const;
export type PushNotificationType = (typeof PushNotificationType)[keyof typeof PushNotificationType];

/**
 * Каналы уведомлений Android (`channel_id`). Приложение создает их при запуске,
 * чтобы пользователь мог отключить, например, только чаты.
 */
export const PushChannel = {
  CHAT: 'chat',
  ATTENDANCE: 'attendance',
} as const;
export type PushChannel = (typeof PushChannel)[keyof typeof PushChannel];
