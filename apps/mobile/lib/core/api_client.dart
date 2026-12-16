import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:http/http.dart' as http;
import 'package:http_parser/http_parser.dart';

import 'api_config.dart';
import 'api_exception.dart';

/// Абстракция HTTP-клиента.
///
/// Интерфейс, а не прямой `http.Client`, потому что репозитории должны
/// тестироваться без сети: тест на «неверный пароль» не должен зависеть от
/// запущенного backend.
abstract class ApiClient {
  Future<Map<String, dynamic>> getJson(String path, {String? token, Map<String, String>? query});

  Future<Map<String, dynamic>> postJson(String path, {Map<String, dynamic>? body, String? token});

  /// PUT нужен для сохранения посещаемости: отметки заменяют состояние журнала,
  /// а не дополняют его, поэтому POST здесь семантически неверен.
  Future<Map<String, dynamic>> putJson(String path, {Map<String, dynamic>? body, String? token});

  /// PATCH нужен для частичных изменений: допуск к экзамену и смена статуса
  /// меняют одно поле и не должны требовать полного тела записи.
  Future<Map<String, dynamic>> patchJson(String path, {Map<String, dynamic>? body, String? token});

  /// DELETE: удаление фото ребёнка (ADR-0027). Ответ обычно пустой (204).
  Future<Map<String, dynamic>> deleteJson(String path, {String? token});

  /// Загрузка файла multipart-полем [field] (фото ребёнка, ADR-0027).
  Future<Map<String, dynamic>> postFile(
    String path, {
    required Uint8List bytes,
    required String filename,
    required String contentType,
    String field = 'file',
    String? token,
  });

  /// Двоичный ответ: фото спортсмена отдаётся только вошедшему (ADR-0027),
  /// поэтому `Image.network` без токена его не загрузит.
  Future<Uint8List> getBytes(String path, {String? token});
}

/// HTTP-клиент поверх пакета `http`.
class HttpApiClient implements ApiClient {
  HttpApiClient({
    required this.config,
    http.Client? client,
    this.timeout = const Duration(seconds: 20),
  }) : _client = client ?? http.Client();

  final ApiConfig config;
  final http.Client _client;

  /// Таймаут запроса. Без него при недоступном сервере экран «висел» бы
  /// бесконечно, и человек не понимал бы, ждать ему или закрывать приложение.
  final Duration timeout;

  @override
  Future<Map<String, dynamic>> getJson(String path, {String? token, Map<String, String>? query}) {
    return _send(path, method: 'GET', token: token, query: query);
  }

  @override
  Future<Map<String, dynamic>> postJson(String path, {Map<String, dynamic>? body, String? token}) {
    return _send(path, method: 'POST', body: body, token: token);
  }

  @override
  Future<Map<String, dynamic>> putJson(String path, {Map<String, dynamic>? body, String? token}) {
    return _send(path, method: 'PUT', body: body, token: token);
  }

  @override
  Future<Map<String, dynamic>> patchJson(String path, {Map<String, dynamic>? body, String? token}) {
    return _send(path, method: 'PATCH', body: body, token: token);
  }

  @override
  Future<Map<String, dynamic>> deleteJson(String path, {String? token}) {
    return _send(path, method: 'DELETE', token: token);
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
    final request = http.MultipartRequest('POST', config.resolve(path))
      ..headers['accept'] = 'application/json'
      ..files.add(
        http.MultipartFile.fromBytes(
          field,
          bytes,
          filename: filename,
          contentType: _mediaType(contentType),
        ),
      );
    if (token != null) {
      request.headers['authorization'] = 'Bearer $token';
    }
    return _guard(() async {
      final streamed = await _client.send(request).timeout(timeout);
      return _decode(await http.Response.fromStream(streamed));
    });
  }

  @override
  Future<Uint8List> getBytes(String path, {String? token}) {
    final headers = <String, String>{if (token != null) 'authorization': 'Bearer $token'};
    return _guard(() async {
      final response = await _client.get(config.resolve(path), headers: headers).timeout(timeout);
      if (response.statusCode >= 200 && response.statusCode < 300) {
        return response.bodyBytes;
      }
      // Ошибка приходит JSON-ом: разбираем как обычный ответ, чтобы 401 запустил
      // продление сессии в RefreshingApiClient.
      _decode(response);
      throw ApiException(
        code: 'UNKNOWN',
        message: 'Ошибка сервера (${response.statusCode})',
        statusCode: response.statusCode,
      );
    });
  }

  /// Ошибки сети и таймаут — понятным текстом, как у JSON-запросов.
  Future<T> _guard<T>(Future<T> Function() run) async {
    try {
      return await run();
    } on TimeoutException {
      throw const ApiException(
        code: 'NETWORK',
        message: 'Сервер не ответил вовремя. Проверьте соединение.',
      );
    } on http.ClientException {
      throw const ApiException(
        code: 'NETWORK',
        message: 'Нет связи с сервером. Проверьте соединение.',
      );
    }
  }

  static MediaType _mediaType(String value) {
    final parts = value.split('/');
    return MediaType(parts.first, parts.length > 1 ? parts[1] : 'octet-stream');
  }

  Future<Map<String, dynamic>> _send(
    String path, {
    required String method,
    Map<String, dynamic>? body,
    String? token,
    Map<String, String>? query,
  }) async {
    final uri = config.resolve(path, query);
    final headers = <String, String>{
      'accept': 'application/json',
      if (body != null) 'content-type': 'application/json',
      if (token != null) 'authorization': 'Bearer $token',
    };

    try {
      final response = await switch (method) {
        'GET' => _client.get(uri, headers: headers),
        'PATCH' => _client.patch(uri, headers: headers, body: jsonEncode(body ?? const {})),
        'PUT' => _client.put(uri, headers: headers, body: jsonEncode(body ?? const {})),
        'DELETE' => _client.delete(uri, headers: headers),
        _ => _client.post(uri, headers: headers, body: jsonEncode(body ?? const {})),
      }.timeout(timeout);

      return _decode(response);
    } on TimeoutException {
      throw const ApiException(
        code: 'NETWORK',
        message: 'Сервер не ответил вовремя. Проверьте соединение.',
      );
    } on http.ClientException {
      throw const ApiException(
        code: 'NETWORK',
        message: 'Нет связи с сервером. Проверьте соединение.',
      );
    }
  }

  Map<String, dynamic> _decode(http.Response response) {
    final text = utf8.decode(response.bodyBytes);

    // 204 и пустое тело — валидный успешный ответ без данных.
    if (text.trim().isEmpty) {
      if (response.statusCode >= 200 && response.statusCode < 300) {
        return const {};
      }
      throw ApiException(
        code: 'UNKNOWN',
        message: 'Пустой ответ сервера (${response.statusCode})',
        statusCode: response.statusCode,
      );
    }

    final Object? decoded;
    try {
      decoded = jsonDecode(text);
    } on FormatException {
      throw ApiException(
        code: 'UNKNOWN',
        message: 'Сервер вернул неожиданный ответ',
        statusCode: response.statusCode,
      );
    }

    if (response.statusCode >= 200 && response.statusCode < 300) {
      if (decoded is Map<String, dynamic>) {
        return decoded;
      }
      // Список или скаляр в успешном ответе: оборачивается, чтобы вызывающий код
      // работал с единым типом.
      return {'data': decoded};
    }

    final errorCode = decoded is Map<String, dynamic> ? decoded['code'] : null;
    final errorMessage = decoded is Map<String, dynamic> ? decoded['message'] : null;

    throw ApiException(
      code: errorCode is String ? errorCode : 'UNKNOWN',
      message: errorMessage is String && errorMessage.isNotEmpty
          ? errorMessage
          : 'Ошибка сервера (${response.statusCode})',
      statusCode: response.statusCode,
    );
  }
}
