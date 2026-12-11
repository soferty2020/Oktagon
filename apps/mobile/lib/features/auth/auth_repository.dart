import '../../core/api_client.dart';
import '../../core/api_exception.dart';
import '../../core/token_storage.dart';
import 'auth_models.dart';

/// Авторизация: вход, восстановление сессии, обновление токена, выход.
///
/// Репозиторий не знает про интерфейс: его задача — привести ответы API к
/// моделям и сохранить токены. Экран входа и состояние приложения живут отдельно,
/// поэтому логику можно тестировать без виджетов.
class AuthRepository {
  AuthRepository({required ApiClient client, required TokenStorage storage})
    : _client = client,
      _storage = storage;

  final ApiClient _client;
  final TokenStorage _storage;

  /// Вход по email и паролю.
  Future<AuthSession> login({required String email, required String password}) async {
    final response = await _client.postJson(
      '/auth/login',
      body: {'email': email.trim(), 'password': password},
    );

    final session = AuthSession.fromJson(response);
    await _storage.write(_toStored(session));
    return session;
  }

  /// Запрос ссылки для сброса пароля на почту (#240, ADR-0024).
  ///
  /// Сервер отвечает одинаково для любого адреса, поэтому успех не означает,
  /// что аккаунт существует. Новый пароль задаётся на странице из письма.
  Future<void> requestPasswordReset(String email) async {
    await _client.postJson('/auth/password/forgot', body: {'email': email.trim()});
  }

  /// Самостоятельная регистрация родителя (ADR-0015).
  ///
  /// Аккаунт создаётся без детей: доступ к ребёнку появляется после привязки
  /// кодом или подтверждённой заявкой. API возвращает готовую сессию — второй
  /// вход не нужен.
  Future<AuthSession> register({
    required String email,
    required String password,
    required String firstName,
    required String lastName,
    String? phone,
  }) async {
    final response = await _client.postJson(
      '/auth/register',
      body: {
        'email': email.trim(),
        'password': password,
        'firstName': firstName.trim(),
        'lastName': lastName.trim(),
        if (phone != null && phone.trim().isNotEmpty) 'phone': phone.trim(),
      },
    );

    final session = AuthSession.fromJson(response);
    await _storage.write(_toStored(session));
    return session;
  }

  /// Пробует восстановить сессию при запуске.
  ///
  /// Возвращает `null`, если сохраненных токенов нет или сервер подтвердил,
  /// что сессии больше нет. Временная недоступность сервера (сеть, таймаут,
  /// 5xx) пробрасывается как [ApiException]: токены при этом остаются, и
  /// вызывающий код показывает «нет связи» с повтором, а не экран входа (#192).
  Future<AuthSession?> restore() async {
    final stored = await _storage.read();
    if (stored == null) {
      return null;
    }

    // Токен еще жив: профиль запрашивается заново, потому что права могли
    // измениться, а в хранилище лежит только токен.
    if (stored.accessExpiresAt.isAfter(DateTime.now())) {
      try {
        final profile = await _client.getJson('/me', token: stored.accessToken);
        return _sessionFromStored(stored, UserProfile.fromJson(profile));
      } on ApiException catch (error) {
        // Сеть, таймаут, 5xx: сервер недоступен, а не сессия неверна.
        // Остальные отказы (401 — токен отозван раньше срока, 403 —
        // блокировка) решает `/auth/refresh`: он либо выдаст новую пару,
        // либо подтвердит, что сессии нет.
        if (_isTransient(error)) {
          rethrow;
        }
      }
    }

    return refresh(stored.refreshToken);
  }

  /// Обновляет access-токен по refresh-токену.
  ///
  /// Возвращает `null`, только если сервер подтвердил, что сессии больше нет
  /// (401/400 на `/auth/refresh`). Временные сбои — сеть, таймаут, 5xx —
  /// пробрасываются: стирать токены из-за недоступного сервера значило бы
  /// разлогинивать человека в метро.
  ///
  /// [persist] = `false` оставляет хранилище нетронутым: и запись новой пары,
  /// и очистку при отказе решает вызывающий код ([save], [discard]). Так
  /// `AuthController` не даёт обновлению, завершившемуся после выхода,
  /// вернуть токены в хранилище (#193).
  Future<AuthSession?> refresh(String refreshToken, {bool persist = true}) async {
    try {
      final response = await _client.postJson(
        '/auth/refresh',
        body: {'refreshToken': refreshToken},
      );

      final session = AuthSession.fromJson(response);
      if (persist) {
        await _storage.write(_toStored(session));
      }
      return session;
    } on ApiException catch (error) {
      if (!_isSessionRejected(error)) {
        rethrow;
      }
      // Подтверждённая недействительность: токены нужно убрать, иначе
      // приложение будет бесконечно пытаться обновиться при каждом запуске.
      if (persist) {
        await _storage.clear();
      }
      return null;
    }
  }

  /// Сохраняет сессию, полученную через `refresh(persist: false)`.
  Future<void> save(AuthSession session) => _storage.write(_toStored(session));

  /// Стирает сохранённые токены после подтверждённого отказа сервера.
  Future<void> discard() => _storage.clear();

  /// Отзывает refresh-токен на сервере, не трогая хранилище.
  ///
  /// Нужен для пары, выданной уже после выхода: её никто не сохранит, и
  /// оставлять её живой на сервере незачем. Ошибки не пробрасываются:
  /// это уборка, а не действие пользователя.
  Future<void> revoke(String refreshToken) async {
    try {
      await _client.postJson('/auth/logout', body: {'refreshToken': refreshToken});
    } on ApiException {
      // Не отозвали — токен истечёт сам.
    }
  }

  /// Временный сбой: ответа нет или сервер не справился. Сессия при этом
  /// может быть вполне живой.
  bool _isTransient(ApiException error) {
    final status = error.statusCode;
    return status == null || status >= 500 || status == 429;
  }

  /// Сервер явно отверг refresh-токен, а не временно недоступен.
  bool _isSessionRejected(ApiException error) {
    final status = error.statusCode;
    if (status == 401 || status == 403 || status == 400) {
      return true;
    }
    // Коды из packages/contracts/src/errors.ts (#196) — на случай, если отказ
    // придёт с другим статусом.
    return error.code == 'UNAUTHENTICATED' ||
        error.code == 'TOKEN_EXPIRED' ||
        error.code == 'TOKEN_INVALID' ||
        error.code == 'USER_BLOCKED';
  }

  /// Выход: отзывает refresh-токен на сервере и очищает хранилище.
  ///
  /// Очистка выполняется всегда: пользователь нажал «выйти», и оставлять токены
  /// на устройстве из-за недоступного сервера было бы неправильно.
  Future<void> logout() async {
    final stored = await _storage.read();
    try {
      if (stored != null) {
        await _client.postJson(
          '/auth/logout',
          body: {'refreshToken': stored.refreshToken},
          token: stored.accessToken,
        );
      }
    } on ApiException {
      // Отзыв не удался, но локальная сессия все равно очищается ниже.
    } finally {
      await _storage.clear();
    }
  }

  StoredTokens _toStored(AuthSession session) => StoredTokens(
    accessToken: session.accessToken,
    refreshToken: session.refreshToken,
    accessExpiresAt: session.accessExpiresAt,
  );

  /// Активация приглашения по коду (ADR-0022).
  ///
  /// Код вводит тренер на экране «У меня есть код»: ссылку из браузера в зале
  /// открывать неудобно. После активации сразу выполняется вход — человек не
  /// должен вводить те же данные дважды.
  Future<AuthSession> acceptInviteCode({
    required String code,
    required String email,
    required String password,
    required String firstName,
    required String lastName,
  }) async {
    await _client.postJson(
      '/auth/accept-invite-code',
      body: {
        'code': code.trim().toUpperCase(),
        'email': email.trim(),
        'password': password,
        'firstName': firstName.trim(),
        'lastName': lastName.trim(),
      },
    );

    return login(email: email, password: password);
  }

  AuthSession _sessionFromStored(StoredTokens stored, UserProfile profile) => AuthSession(
    accessToken: stored.accessToken,
    refreshToken: stored.refreshToken,
    accessExpiresAt: stored.accessExpiresAt,
    user: profile,
  );
}
