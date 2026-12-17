import 'dart:typed_data';

import 'package:octagon_mobile/core/api_client.dart';
import 'package:octagon_mobile/core/api_exception.dart';

/// Фейковый клиент API для тестов: сеть не нужна, ответы задаются в тесте.
class FakeApiClient implements ApiClient {
  /// Ответы по ключу `METHOD путь`; запрос должен быть зарегистрирован.
  final Map<String, Map<String, dynamic>> responses = {};

  /// Ошибки по тому же ключу: проверяют обработку отказов.
  final Map<String, ApiException> errors = {};

  /// Задержки по тому же ключу: ответ приходит, когда завершится future.
  /// Нужны тестам гонок (выход во время обновления сессии).
  final Map<String, Future<void>> gates = {};

  /// Журнал вызовов: позволяет проверить, что запрос действительно ушел.
  final List<String> calls = [];

  /// Токены, с которыми выполнялись запросы.
  final List<String?> tokens = [];

  /// Тела POST-запросов по порядку: проверяют, что ушло на сервер.
  final List<Map<String, dynamic>?> postBodies = [];

  /// Параметры строки запроса по каждому вызову.
  final List<Map<String, String>?> queries = [];

  @override
  Future<Map<String, dynamic>> getJson(String path, {String? token, Map<String, String>? query}) {
    queries.add(query);
    return _respond('GET $path', token);
  }

  @override
  Future<Map<String, dynamic>> postJson(String path, {Map<String, dynamic>? body, String? token}) {
    queries.add(null);
    postBodies.add(body);
    return _respond('POST $path', token);
  }

  @override
  Future<Map<String, dynamic>> putJson(String path, {Map<String, dynamic>? body, String? token}) {
    queries.add(null);
    return _respond('PUT $path', token);
  }

  @override
  Future<Map<String, dynamic>> patchJson(String path, {Map<String, dynamic>? body, String? token}) {
    queries.add(null);
    return _respond('PATCH $path', token);
  }

  /// Загруженные файлы по порядку: имя и тип (ADR-0027).
  final List<({String path, String filename, String contentType, int size})> uploads = [];

  /// Двоичные ответы `GET путь` (фото спортсмена).
  final Map<String, Uint8List> bytes = {};

  @override
  Future<Map<String, dynamic>> deleteJson(String path, {String? token}) {
    queries.add(null);
    return _respond('DELETE $path', token);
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
    queries.add(null);
    uploads.add((path: path, filename: filename, contentType: contentType, size: bytes.length));
    return _respond('POST $path', token);
  }

  @override
  Future<Uint8List> getBytes(String path, {String? token}) async {
    calls.add('GET $path');
    tokens.add(token);
    final error = errors['GET $path'];
    if (error != null) {
      throw error;
    }
    final body = bytes[path];
    if (body == null) {
      throw const ApiException(code: 'NOT_FOUND', message: 'Фото не найдено', statusCode: 404);
    }
    return body;
  }

  Future<Map<String, dynamic>> _respond(String call, String? token) async {
    calls.add(call);
    tokens.add(token);

    final gate = gates[call];
    if (gate != null) {
      await gate;
    }

    final error = errors[call];
    if (error != null) {
      throw error;
    }

    final response = responses[call];
    if (response == null) {
      throw StateError('Нет ответа для $call: тест должен его задать');
    }
    return response;
  }
}
