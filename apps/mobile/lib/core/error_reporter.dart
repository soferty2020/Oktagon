import 'dart:async';

import 'package:flutter/foundation.dart';

import 'api_client.dart';

/// Отправка ошибок приложения в мониторинг (#253, ADR-0026).
///
/// Ошибки уходят в `POST /client-errors` с источником `MOBILE` и видны в
/// разделе «Ошибки» админки. Отправка не блокирует интерфейс и никогда не
/// бросает: отчёт об ошибке не должен порождать новую ошибку.
///
/// Ошибка в `build` повторяется на каждом кадре, поэтому одна и та же ошибка
/// шлётся не чаще раза в [dedupeWindow], и всего не больше [maxPerMinute]
/// отчётов в минуту.
class ErrorReporter {
  ErrorReporter({
    required ApiClient client,
    String? Function()? currentToken,
    this.release,
    String? platform,
    DateTime Function()? now,
    this.maxPerMinute = 10,
    this.dedupeWindow = const Duration(minutes: 1),
  }) : _client = client,
       _currentToken = currentToken ?? (() => null),
       platform = platform ?? _defaultPlatform(),
       _now = now ?? DateTime.now;

  final ApiClient _client;
  final String? Function() _currentToken;
  final DateTime Function() _now;

  /// Версия сборки: `--dart-define=APP_VERSION=…`; без неё поле не отправляется.
  final String? release;

  /// `android`, `iOS`, `web`.
  final String platform;

  final int maxPerMinute;
  final Duration dedupeWindow;

  final Map<String, DateTime> _recent = {};
  DateTime? _windowStart;
  int _sentInWindow = 0;

  /// Версия из переменных сборки (пусто — неизвестна).
  static String? releaseFromEnvironment() {
    const value = String.fromEnvironment('APP_VERSION');
    return value.isEmpty ? null : value;
  }

  static String _defaultPlatform() => kIsWeb ? 'web' : defaultTargetPlatform.name;

  /// Отчёт, который уйдёт на сервер. Вынесен отдельно ради тестов.
  @visibleForTesting
  Map<String, dynamic> buildReport(
    Object error,
    StackTrace? stack, {
    String? screen,
    Map<String, String> context = const {},
  }) {
    final message = _limit(error.toString(), 10000);
    final stackText = stack?.toString().trim() ?? '';
    final labels = <String, String>{
      for (final entry in context.entries)
        if (entry.value.isNotEmpty) entry.key: _limit(entry.value, 500),
    };

    return {
      'source': 'MOBILE',
      'name': _limit(error.runtimeType.toString(), 200),
      'message': message.isEmpty ? '(без сообщения)' : message,
      if (stackText.isNotEmpty) 'stack': _limit(stackText, 60000),
      if (screen != null && screen.isNotEmpty) 'url': screen,
      if (release != null) 'release': release,
      'platform': platform,
      if (labels.isNotEmpty) 'context': labels,
    };
  }

  /// Отправляет отчёт. `false` — отчёт не ушёл: повтор, лимит или сбой сети.
  Future<bool> report(
    Object error,
    StackTrace? stack, {
    String? screen,
    Map<String, String> context = const {},
  }) async {
    try {
      final payload = buildReport(error, stack, screen: screen, context: context);
      final key = '${payload['name']}\n${payload['message']}\n${screen ?? ''}';
      final now = _now();

      final last = _recent[key];
      if (last != null && now.difference(last) < dedupeWindow) {
        return false;
      }
      final windowStart = _windowStart;
      if (windowStart == null || now.difference(windowStart) >= const Duration(minutes: 1)) {
        _windowStart = now;
        _sentInWindow = 0;
      }
      if (_sentInWindow >= maxPerMinute) {
        return false;
      }

      _recent[key] = now;
      _sentInWindow += 1;
      if (_recent.length > 100) {
        _recent.removeWhere((_, at) => now.difference(at) >= dedupeWindow);
      }

      await _client.postJson('/client-errors', body: payload, token: _currentToken());
      return true;
    } catch (_) {
      // Сеть, лимит сервера, что угодно: глотаем, иначе отчёт об ошибке
      // вызвал бы новую ошибку и новый отчёт.
      return false;
    }
  }

  /// Ошибка фреймворка (build, layout, жесты).
  void reportFlutterError(FlutterErrorDetails details) {
    unawaited(
      report(
        details.exception,
        details.stack,
        context: {
          if (details.library != null) 'library': details.library!,
          if (details.context != null) 'context': details.context.toString(),
        },
      ),
    );
  }

  /// Подключает отчёты к обработчикам ошибок Flutter и платформы.
  ///
  /// Прежний `FlutterError.onError` сохраняется: в debug ошибка по-прежнему
  /// печатается в консоль и показывается красным экраном.
  void install() {
    final previous = FlutterError.onError;
    FlutterError.onError = (details) {
      previous?.call(details);
      reportFlutterError(details);
    };

    PlatformDispatcher.instance.onError = (error, stack) {
      debugPrint('Необработанная ошибка: $error');
      unawaited(report(error, stack));
      // true — ошибка обработана: приложение продолжает работать.
      return true;
    };
  }

  static String _limit(String value, int max) =>
      value.length > max ? '${value.substring(0, max - 1)}…' : value;
}
