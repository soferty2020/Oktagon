import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// Хранилище токенов сессии.
///
/// Интерфейс, а не сразу плагин: тесты не должны требовать нативного хранилища,
/// а в будущем может появиться другой способ хранения (например, биометрия).
abstract class TokenStorage {
  Future<StoredTokens?> read();

  Future<void> write(StoredTokens tokens);

  Future<void> clear();
}

/// Токены, сохраненные на устройстве.
class StoredTokens {
  const StoredTokens({
    required this.accessToken,
    required this.refreshToken,
    required this.accessExpiresAt,
  });

  final String accessToken;
  final String refreshToken;

  /// Момент истечения access-токена. Нужен, чтобы не делать заведомо
  /// отклоненный запрос: истекший токен обновляется заранее.
  final DateTime accessExpiresAt;
}

/// Хранилище в защищенном хранилище платформы (Keychain на iOS, Keystore на
/// Android).
///
/// Токены дают доступ к данным клуба, поэтому SharedPreferences не подходит: там
/// данные лежат открытым текстом и попадают в резервные копии.
class SecureTokenStorage implements TokenStorage {
  SecureTokenStorage({FlutterSecureStorage? storage})
      : _storage = storage ??
            const FlutterSecureStorage(
              aOptions: AndroidOptions(encryptedSharedPreferences: true),
            );

  final FlutterSecureStorage _storage;

  static const _accessKey = 'auth.access_token';
  static const _refreshKey = 'auth.refresh_token';
  static const _expiresKey = 'auth.access_expires_at';

  @override
  Future<StoredTokens?> read() async {
    final String? access;
    final String? refresh;
    final String? expires;
    try {
      access = await _storage.read(key: _accessKey);
      refresh = await _storage.read(key: _refreshKey);
      expires = await _storage.read(key: _expiresKey);
    } on PlatformException {
      // Хранилище не расшифровывается: например, Android восстановил данные
      // из бэкапа на другом телефоне, а ключа Keystore там нет. Сессию уже не
      // вернуть, и без очистки ошибка повторялась бы при каждом запуске (#192).
      await _clearSafely();
      return null;
    }

    if (access == null || refresh == null || expires == null) {
      return null;
    }

    final expiresAt = DateTime.tryParse(expires);
    if (expiresAt == null) {
      // Испорченное значение: надежнее начать с чистого состояния, чем падать
      // при каждом запуске.
      await clear();
      return null;
    }

    return StoredTokens(
      accessToken: access,
      refreshToken: refresh,
      accessExpiresAt: expiresAt,
    );
  }

  /// Очистка, которая не падает: при повреждённом хранилище удаление тоже
  /// может бросить, а показать экран входа нужно в любом случае.
  Future<void> _clearSafely() async {
    try {
      await _storage.deleteAll();
    } on PlatformException {
      // Нечего делать: следующая запись перезапишет ключи.
    }
  }

  @override
  Future<void> write(StoredTokens tokens) async {
    await _storage.write(key: _accessKey, value: tokens.accessToken);
    await _storage.write(key: _refreshKey, value: tokens.refreshToken);
    await _storage.write(
      key: _expiresKey,
      value: tokens.accessExpiresAt.toUtc().toIso8601String(),
    );
  }

  @override
  Future<void> clear() async {
    await _storage.delete(key: _accessKey);
    await _storage.delete(key: _refreshKey);
    await _storage.delete(key: _expiresKey);
  }
}
