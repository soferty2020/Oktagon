import 'package:flutter/foundation.dart';

import 'api_client.dart';
import 'api_exception.dart';

/// Клиент с продлением сессии.
///
/// Access-токен живёт 15 минут. Без продления приложение на телефоне
/// перестаёт грузить данные, пока человек не перезапустит его вручную:
/// каждый запрос получает 401, а экраны показывают «не удалось загрузить».
///
/// Обёртка перехватывает 401, один раз обновляет сессию и повторяет запрос с
/// новым токеном. Параллельные запросы ждут одно и то же обновление, чтобы не
/// устроить шторм из `/auth/refresh`.
///
/// Токен запроса берётся из текущей сессии ([currentToken]), а токен от
/// вызывающего кода означает только «запрос с авторизацией» (#193). Экраны и
/// контроллеры запоминают токен при загрузке, и после продления они слали бы
/// устаревший: каждый такой запрос получал 401 и запускал новое обновление,
/// ротируя refresh-токен и расходуя лимит обновлений по IP.
class RefreshingApiClient implements ApiClient {
  RefreshingApiClient({
    required ApiClient inner,
    required Future<String?> Function() onRefresh,
    String? Function()? currentToken,
  }) : _inner = inner,
       _onRefresh = onRefresh,
       _currentToken = currentToken ?? _none;

  final ApiClient _inner;
  final Future<String?> Function() _onRefresh;
  final String? Function() _currentToken;

  static String? _none() => null;

  Future<String?>? _pendingRefresh;

  /// Обновление сессии, общее для всех ожидающих запросов.
  Future<String?> _refresh() {
    final pending = _pendingRefresh;
    if (pending != null) {
      return pending;
    }
    final future = _onRefresh().whenComplete(() => _pendingRefresh = null);
    _pendingRefresh = future;
    return future;
  }

  Future<T> _run<T>(Future<T> Function(String? token) call, String? token) async {
    // Публичный запрос остаётся публичным; авторизованный идёт с актуальным
    // токеном сессии, а если сессии уже нет — с тем, что передали.
    final used = token == null ? null : (_currentToken() ?? token);
    try {
      return await call(used);
    } on ApiException catch (error) {
      // Продлеваем только при явном 401 и только если запрос был с токеном:
      // на публичных маршрутах (вход, здоровье) продлевать нечего.
      if (error.statusCode != 401 || used == null) {
        rethrow;
      }
      // Пока запрос шёл, сессию уже продлил другой запрос: повторяем с новым
      // токеном, не ротируя refresh ещё раз.
      final current = _currentToken();
      if (current != null && current != used) {
        return call(current);
      }
      String? fresh;
      try {
        fresh = await _refresh();
      } catch (_) {
        // Продление сорвалось по сети или 5xx: сессия остаётся живой,
        // наружу уходит исходная 401 — следующий запрос попробует снова.
        throw error;
      }
      if (fresh == null || fresh == used) {
        // Сервер подтвердил, что сессии нет: вызывающий код покажет вход.
        rethrow;
      }
      return call(fresh);
    }
  }

  @override
  Future<Map<String, dynamic>> getJson(String path, {String? token, Map<String, String>? query}) {
    return _run((value) => _inner.getJson(path, token: value, query: query), token);
  }

  @override
  Future<Map<String, dynamic>> postJson(String path, {Map<String, dynamic>? body, String? token}) {
    return _run((value) => _inner.postJson(path, body: body, token: value), token);
  }

  @override
  Future<Map<String, dynamic>> putJson(String path, {Map<String, dynamic>? body, String? token}) {
    return _run((value) => _inner.putJson(path, body: body, token: value), token);
  }

  @override
  Future<Map<String, dynamic>> patchJson(String path, {Map<String, dynamic>? body, String? token}) {
    return _run((value) => _inner.patchJson(path, body: body, token: value), token);
  }

  @override
  Future<Map<String, dynamic>> deleteJson(String path, {String? token}) {
    return _run((value) => _inner.deleteJson(path, token: value), token);
  }

  @override
  Future<Map<String, dynamic>> postFile(
    String path, {
    required Uint8List bytes,
    required String filename,
    required String contentType,
    String field = 'file',
    String? token,
  }) {
    return _run(
      (value) => _inner.postFile(
        path,
        bytes: bytes,
        filename: filename,
        contentType: contentType,
        field: field,
        token: value,
      ),
      token,
    );
  }

  @override
  Future<Uint8List> getBytes(String path, {String? token}) {
    return _run((value) => _inner.getBytes(path, token: value), token);
  }

  @visibleForTesting
  void resetPendingRefreshForTest() => _pendingRefresh = null;
}
