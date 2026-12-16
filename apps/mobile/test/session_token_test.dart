import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:octagon_mobile/core/api_client.dart';
import 'package:octagon_mobile/core/api_exception.dart';
import 'package:octagon_mobile/core/refreshing_api_client.dart';
import 'package:octagon_mobile/core/token_storage.dart';
import 'package:octagon_mobile/features/auth/auth_controller.dart';
import 'package:octagon_mobile/features/auth/auth_repository.dart';

import 'auth_repository_test.dart' show sessionResponse;
import 'support/fake_api_client.dart';
import 'support/in_memory_token_storage.dart';
import 'support/no_file_transfer.dart';

/// Сервер, который принимает только один действующий токен.
class _Server with NoFileTransfer implements ApiClient {
  _Server(this.valid);

  String valid;
  final List<String?> tokens = [];

  Future<Map<String, dynamic>> _answer(String? token) async {
    tokens.add(token);
    if (token != valid) {
      throw const ApiException(code: 'UNAUTHENTICATED', message: 'x', statusCode: 401);
    }
    return {'token': token};
  }

  @override
  Future<Map<String, dynamic>> getJson(String path, {String? token, Map<String, String>? query}) =>
      _answer(token);

  @override
  Future<Map<String, dynamic>> postJson(String path, {Map<String, dynamic>? body, String? token}) =>
      _answer(token);

  @override
  Future<Map<String, dynamic>> putJson(String path, {Map<String, dynamic>? body, String? token}) =>
      _answer(token);

  @override
  Future<Map<String, dynamic>> patchJson(
    String path, {
    Map<String, dynamic>? body,
    String? token,
  }) => _answer(token);
}

void main() {
  group('актуальный токен из сессии (#193)', () {
    test('запомненный контроллером устаревший токен не запускает refresh', () async {
      final server = _Server('fresh');
      var refreshes = 0;
      final client = RefreshingApiClient(
        inner: server,
        onRefresh: () async {
          refreshes++;
          return 'other';
        },
        currentToken: () => 'fresh',
      );

      // Контроллер запомнил токен 15 минут назад и шлёт его в каждом retry().
      for (var i = 0; i < 3; i++) {
        await client.getJson('/conversations', token: 'stale');
      }

      expect(refreshes, 0);
      expect(server.tokens, ['fresh', 'fresh', 'fresh']);
    });

    test('сессию продлили, пока шёл запрос: повтор без второго refresh', () async {
      final server = _Server('old');
      var current = 'old';
      var refreshes = 0;
      final client = RefreshingApiClient(
        inner: server,
        onRefresh: () async {
          refreshes++;
          return 'unexpected';
        },
        currentToken: () => current,
      );

      // Запрос ушёл со старым токеном, а ответ 401 пришёл уже после того, как
      // другой запрос продлил сессию.
      server.valid = 'new';
      final pending = client.getJson('/me', token: 'old');
      current = 'new';
      final result = await pending;

      expect(result['token'], 'new');
      expect(refreshes, 0);
    });

    test('без сессии используется переданный токен', () async {
      final server = _Server('given');
      final client = RefreshingApiClient(
        inner: server,
        onRefresh: () async => null,
        currentToken: () => null,
      );

      final result = await client.getJson('/me', token: 'given');

      expect(result['token'], 'given');
    });
  });

  group('выход во время обновления сессии (#193)', () {
    late FakeApiClient api;
    late InMemoryTokenStorage storage;
    late AuthController controller;

    setUp(() async {
      api = FakeApiClient();
      storage = InMemoryTokenStorage();
      controller = AuthController(
        repository: AuthRepository(client: api, storage: storage),
      );
      api.responses['POST /auth/login'] = sessionResponse(accessToken: 'a1', refreshToken: 'r1');
      await controller.login(email: 'parent@octagon.local', password: 'secret-123');
      api.responses['POST /auth/logout'] = const {};
    });

    test('обновление, завершившееся после выхода, не возвращает сессию', () async {
      final release = Completer<void>();
      api.gates['POST /auth/refresh'] = release.future;
      api.responses['POST /auth/refresh'] = sessionResponse(accessToken: 'a2', refreshToken: 'r2');

      final refreshing = controller.refreshSession();
      final loggingOut = controller.logout();
      release.complete();

      expect(await refreshing, isNull);
      await loggingOut;
      // Отзыв выданной пары идёт фоном.
      await Future<void>.delayed(Duration.zero);

      expect(controller.status, AuthStatus.unauthenticated);
      expect(controller.session, isNull);
      expect(await storage.read(), isNull);
      // Отозваны и прежний refresh (выход), и выданный уже после него.
      expect(api.calls.where((call) => call == 'POST /auth/logout').length, 2);
    });

    test('параллельные вызовы refreshSession дают одно обновление', () async {
      api.responses['POST /auth/refresh'] = sessionResponse(accessToken: 'a2');

      final tokens = await Future.wait([controller.refreshSession(), controller.refreshSession()]);

      expect(tokens, ['a2', 'a2']);
      expect(api.calls.where((call) => call == 'POST /auth/refresh').length, 1);
      expect((await storage.read())?.accessToken, 'a2');
    });

    test('отказ сервера при обновлении стирает токены', () async {
      api.errors['POST /auth/refresh'] = const ApiException(
        code: 'UNAUTHENTICATED',
        message: 'x',
        statusCode: 401,
      );

      expect(await controller.refreshSession(), isNull);
      expect(controller.status, AuthStatus.unauthenticated);
      expect(await storage.read(), isNull);
    });
  });

  test('хранилище не тронуто при refresh(persist: false)', () async {
    final api = FakeApiClient();
    final storage = InMemoryTokenStorage();
    await storage.write(
      StoredTokens(accessToken: 'a', refreshToken: 'r', accessExpiresAt: DateTime.now()),
    );
    api.errors['POST /auth/refresh'] = const ApiException(
      code: 'UNAUTHENTICATED',
      message: 'x',
      statusCode: 401,
    );

    final result = await AuthRepository(client: api, storage: storage).refresh('r', persist: false);

    expect(result, isNull);
    expect(await storage.read(), isNotNull);
  });
}
