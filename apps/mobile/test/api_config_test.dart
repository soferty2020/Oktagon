import 'package:flutter_test/flutter_test.dart';
import 'package:octagon_mobile/core/api_config.dart';

void main() {
  test('release-сборка без https падает с понятной ошибкой (#196)', () {
    expect(
      () => ApiConfig.checkReleaseUrl('http://192.168.1.10:3000/api/v1', isRelease: true),
      throwsA(isA<StateError>().having((e) => e.message, 'message', contains('https'))),
    );
  });

  test('release-сборка с https проходит', () {
    ApiConfig.checkReleaseUrl('https://api.example.com/api/v1', isRelease: true);
  });

  test('debug-сборка допускает http для локального API', () {
    ApiConfig.checkReleaseUrl('http://10.0.2.2:3000/api/v1', isRelease: false);
  });
}
