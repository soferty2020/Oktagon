import 'dart:async';

import 'package:flutter/foundation.dart';

import '../../core/api_exception.dart';
import 'auth_models.dart';
import 'auth_repository.dart';

/// Состояние сессии в приложении.
enum AuthStatus {
  /// Проверяется сохраненная сессия при запуске.
  checking,

  /// Пользователь не вошел.
  unauthenticated,

  /// Пользователь вошел.
  authenticated,

  /// Сохраненная сессия есть, но сервер при запуске недоступен (#192).
  /// Токены не стираются: экран предлагает повторить, а не войти заново.
  offline,
}

/// Держит состояние входа и связывает экран с репозиторием.
///
/// `ChangeNotifier`, а не сторонний менеджер состояния: в приложении одно
/// глобальное состояние (сессия), и добавлять зависимость ради него означало бы
/// усложнять сборку без выгоды.
class AuthController extends ChangeNotifier {
  AuthController({required AuthRepository repository}) : _repository = repository;

  /// Готовая сессия для виджет-тестов переходов: вход через сеть не нужен.
  @visibleForTesting
  void setSessionForTest(AuthSession session) {
    _session = session;
    _status = AuthStatus.authenticated;
  }

  final AuthRepository _repository;

  AuthStatus _status = AuthStatus.checking;
  AuthSession? _session;
  String? _error;
  bool _busy = false;

  /// Номер сессии: растёт при выходе. Обновление, начатое в прежней сессии,
  /// по нему понимает, что его результат уже не нужен.
  int _generation = 0;

  /// Идущее обновление сессии: выход дожидается его.
  Future<String?>? _refreshing;

  AuthStatus get status => _status;
  AuthSession? get session => _session;
  UserProfile? get user => _session?.user;

  /// Текст последней ошибки входа.
  String? get error => _error;

  /// Идет ли запрос (блокирует кнопку, чтобы не отправить форму дважды).
  bool get busy => _busy;

  /// Проверяет сохраненную сессию при запуске приложения.
  Future<void> restore() async {
    _status = AuthStatus.checking;
    notifyListeners();

    _error = null;
    try {
      final restored = await _repository.restore();
      _session = restored;
      _status = restored == null ? AuthStatus.unauthenticated : AuthStatus.authenticated;
    } on ApiException catch (error) {
      // Сервер недоступен: без этой ветки статус навсегда оставался
      // `checking`, и приложение висело на заставке (#192).
      _session = null;
      _status = AuthStatus.offline;
      _error = describeAuthError(error);
    } catch (_) {
      // Любой другой сбой (например, хранилище) не должен оставлять заставку:
      // экран входа — единственное состояние, из которого можно продолжить.
      _session = null;
      _status = AuthStatus.unauthenticated;
    }
    notifyListeners();
  }

  /// Продлевает access-токен. Возвращает новый токен или `null`, если
  /// refresh-токен больше не действует — тогда сессия сбрасывается и
  /// приложение показывает экран входа вместо пустых экранов.
  Future<String?> refreshSession() {
    final pending = _refreshing;
    if (pending != null) {
      return pending;
    }
    final future = _refreshSession().whenComplete(() => _refreshing = null);
    _refreshing = future;
    return future;
  }

  Future<String?> _refreshSession() async {
    final current = _session;
    if (current == null) {
      return null;
    }
    final generation = _generation;
    final refreshed = await _repository.refresh(current.refreshToken, persist: false);

    // Пока шло обновление, человек нажал «Выйти» (#193). Без этой проверки
    // ответ вернул бы сессию в память и в хранилище, и после выхода человек
    // снова оказывался бы в аккаунте. Выданную пару отзываем: её никто не
    // сохранит.
    if (generation != _generation) {
      if (refreshed != null) {
        unawaited(_repository.revoke(refreshed.refreshToken));
      }
      return null;
    }

    if (refreshed == null) {
      await _repository.discard();
      _session = null;
      _status = AuthStatus.unauthenticated;
      notifyListeners();
      return null;
    }
    await _repository.save(refreshed);
    _session = refreshed;
    _status = AuthStatus.authenticated;
    notifyListeners();
    return refreshed.accessToken;
  }

  /// Вход по email и паролю.
  Future<bool> login({required String email, required String password}) async {
    _busy = true;
    _error = null;
    notifyListeners();

    try {
      _session = await _repository.login(email: email, password: password);
      _status = AuthStatus.authenticated;
      return true;
    } on ApiException catch (error) {
      _error = describeAuthError(error);
      // Неудачная попытка входа — это состояние «не авторизован», а не
      // «проверяется»: иначе экран остался бы на заставке вместо формы.
      _status = AuthStatus.unauthenticated;
      return false;
    } finally {
      _busy = false;
      notifyListeners();
    }
  }

  /// Запрос ссылки сброса пароля (#240).
  ///
  /// Состояние экрана входа (`busy`, `error`) не трогает: у экрана
  /// восстановления своё состояние. Ошибка пробрасывается как [ApiException].
  Future<void> requestPasswordReset(String email) => _repository.requestPasswordReset(email);

  /// Самостоятельная регистрация родителя (ADR-0015).
  ///
  /// После успеха человек сразу авторизован, но детей у него нет: он видит
  /// общие разделы клуба и может привязать ребёнка кодом или заявкой.
  Future<bool> register({
    required String email,
    required String password,
    required String firstName,
    required String lastName,
    String? phone,
  }) async {
    _busy = true;
    _error = null;
    notifyListeners();

    try {
      _session = await _repository.register(
        email: email,
        password: password,
        firstName: firstName,
        lastName: lastName,
        phone: phone,
      );
      _status = AuthStatus.authenticated;
      return true;
    } on ApiException catch (error) {
      _error = describeAuthError(error);
      _status = AuthStatus.unauthenticated;
      return false;
    } finally {
      _busy = false;
      notifyListeners();
    }
  }

  /// Активация приглашения по коду (ADR-0022).
  ///
  /// Отдельный метод, а не «ввод кода как логин»: после активации сразу
  /// выполняется вход, и человек оказывается в интерфейсе своей роли.
  Future<bool> acceptInviteCode({
    required String code,
    required String email,
    required String password,
    required String firstName,
    required String lastName,
  }) async {
    _busy = true;
    _error = null;
    notifyListeners();

    try {
      _session = await _repository.acceptInviteCode(
        code: code,
        email: email,
        password: password,
        firstName: firstName,
        lastName: lastName,
      );
      _status = AuthStatus.authenticated;
      return true;
    } on ApiException catch (error) {
      _error = describeAuthError(error);
      _status = AuthStatus.unauthenticated;
      return false;
    } finally {
      _busy = false;
      notifyListeners();
    }
  }

  /// Выход из аккаунта.
  Future<void> logout() async {
    // Обновление, которое ещё идёт, увидит смену поколения и ничего не
    // сохранит. Ждём его, чтобы его запись не легла в хранилище после
    // очистки (#193).
    _generation++;
    _busy = true;
    notifyListeners();

    try {
      final pending = _refreshing;
      if (pending != null) {
        await pending.then<void>((_) {}, onError: (Object _) {});
      }
      await _repository.logout();
    } finally {
      _session = null;
      _status = AuthStatus.unauthenticated;
      _busy = false;
      notifyListeners();
    }
  }
}

/// Текст ошибки входа для пользователя.
///
/// Основные случаи объясняются своими словами: «неверный пароль» и «нет связи»
/// требуют разных действий, и общий текст заставил бы человека перебирать
/// причины.
String describeAuthError(ApiException error) {
  switch (error.code) {
    case 'INVALID_CREDENTIALS':
      return 'Неверная почта или пароль';
    case 'USER_BLOCKED':
      return 'Учетная запись заблокирована. Обратитесь к администратору клуба.';
    case 'INVITE_INVALID':
      return 'Приглашение недействительно: попросите новое у администратора.';
    case 'INVITE_EXPIRED':
      return 'Срок приглашения истёк: попросите новое у администратора.';
    case 'INVITE_ALREADY_USED':
      return 'Приглашение уже использовано. Войдите с почтой и паролем, указанными при активации.';
    case 'INVITE_EMAIL_MISMATCH':
      return 'Приглашение выдано на другую почту: укажите адрес, на который оно пришло.';
    case 'EMAIL_ALREADY_EXISTS':
      return 'Аккаунт с этой почтой уже есть. Войдите или восстановите пароль: «Забыли пароль?» на экране входа.';
    // Коды — из packages/contracts/src/errors.ts (#196): раньше здесь ждали
    // TOO_MANY_REQUESTS, которого API не отдаёт.
    case 'RATE_LIMITED':
      return 'Слишком много попыток входа. Подождите минуту и попробуйте снова.';
    case 'NETWORK':
      return error.message;
    case 'VALIDATION_FAILED':
      return 'Проверьте почту и пароль: адрес почты должен быть корректным, пароль — не короче 8 символов.';
    default:
      return error.message;
  }
}
