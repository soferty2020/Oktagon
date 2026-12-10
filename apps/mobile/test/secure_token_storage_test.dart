import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:octagon_mobile/core/token_storage.dart';

/// Хранилище платформы, которое не расшифровывается: так ведёт себя Android
/// после восстановления бэкапа на другом телефоне (#192).
class _UndecryptableStorage implements FlutterSecureStorage {
  bool wiped = false;

  @override
  dynamic noSuchMethod(Invocation invocation) {
    if (invocation.memberName == #read) {
      return Future<String?>.error(
        PlatformException(code: 'Exception encountered', message: 'BAD_DECRYPT'),
      );
    }
    if (invocation.memberName == #deleteAll) {
      wiped = true;
      return Future<void>.value();
    }
    return super.noSuchMethod(invocation);
  }
}

void main() {
  test('нерасшифровываемое хранилище очищается и даёт «нет сессии»', () async {
    final platform = _UndecryptableStorage();
    final storage = SecureTokenStorage(storage: platform);

    final tokens = await storage.read();

    expect(tokens, isNull);
    expect(platform.wiped, isTrue);
  });
}
