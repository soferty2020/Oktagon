import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:octagon_mobile/core/api_exception.dart';
import 'package:octagon_mobile/core/error_reporter.dart';

import 'support/fake_api_client.dart';

/// Отправка ошибок приложения в мониторинг (#253, ADR-0026).
void main() {
  late FakeApiClient client;
  late DateTime clock;
  String? token;

  ErrorReporter reporter({int maxPerMinute = 10}) => ErrorReporter(
    client: client,
    currentToken: () => token,
    release: '0.1.0-rc.1+1',
    platform: 'android',
    now: () => clock,
    maxPerMinute: maxPerMinute,
  );

  setUp(() {
    client = FakeApiClient();
    client.responses['POST /client-errors'] = const {'ok': true};
    clock = DateTime(2026, 12, 11, 20);
    token = null;
  });

  test('отчёт: класс, сообщение, стек, версия, платформа, экран и метки', () {
    final report = reporter().buildReport(
      StateError('нет группы'),
      StackTrace.fromString('#0 main (package:octagon/main.dart:1:1)'),
      screen: '/schedule',
      context: {'library': 'widgets library', 'empty': ''},
    );

    expect(report['source'], 'MOBILE');
    expect(report['name'], 'StateError');
    expect(report['message'], 'Bad state: нет группы');
    expect(report['stack'], contains('main.dart'));
    expect(report['url'], '/schedule');
    expect(report['release'], '0.1.0-rc.1+1');
    expect(report['platform'], 'android');
    expect(report['context'], {'library': 'widgets library'});
  });

  test('без стека и экрана лишних полей нет; длинное сообщение обрезается', () {
    final report = reporter().buildReport('x' * 20000, null);

    expect(report.containsKey('stack'), isFalse);
    expect(report.containsKey('url'), isFalse);
    expect(report.containsKey('context'), isFalse);
    expect((report['message'] as String).length, 10000);
  });

  test('отправляет с токеном текущей сессии', () async {
    token = 'access';

    expect(await reporter().report(Exception('boom'), null), isTrue);

    expect(client.calls, ['POST /client-errors']);
    expect(client.tokens, ['access']);
    expect(client.postBodies.single?['source'], 'MOBILE');
  });

  test('одну и ту же ошибку подряд не шлёт, через минуту — снова', () async {
    final r = reporter();

    expect(await r.report(Exception('boom'), null), isTrue);
    expect(await r.report(Exception('boom'), null), isFalse);
    expect(await r.report(Exception('other'), null), isTrue);
    clock = clock.add(const Duration(minutes: 1));
    expect(await r.report(Exception('boom'), null), isTrue);
    expect(client.calls, hasLength(3));
  });

  test('не больше N отчётов в минуту', () async {
    final r = reporter(maxPerMinute: 2);

    await r.report(Exception('1'), null);
    await r.report(Exception('2'), null);
    expect(await r.report(Exception('3'), null), isFalse);
    clock = clock.add(const Duration(minutes: 1));
    expect(await r.report(Exception('4'), null), isTrue);
    expect(client.calls, hasLength(3));
  });

  test('сбой отправки не пробрасывается', () async {
    client.errors['POST /client-errors'] = const ApiException(
      code: 'NETWORK',
      message: 'Нет связи',
    );

    expect(await reporter().report(Exception('boom'), null), isFalse);
  });

  test('ошибка фреймворка уходит с библиотекой', () async {
    reporter().reportFlutterError(
      FlutterErrorDetails(exception: FlutterError('overflow'), library: 'rendering library'),
    );
    await Future<void>.delayed(Duration.zero);

    expect(client.postBodies.single?['context'], {'library': 'rendering library'});
  });
}
