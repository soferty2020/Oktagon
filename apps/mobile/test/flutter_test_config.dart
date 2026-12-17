import 'dart:async';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';

/// Общая настройка тестов: сравнение golden-скриншотов (#263).
///
/// Эталоны в `test/goldens` создаются на Linux, как в CI, и там сравниваются
/// попиксельно. На Windows и macOS сглаживание текста может отличаться на доли
/// процента, поэтому там допускается небольшое расхождение: иначе тесты падали
/// бы у разработчика при неизменном интерфейсе. Реальную регрессию поймает CI.
Future<void> testExecutable(FutureOr<void> Function() testMain) async {
  if (!Platform.isLinux && goldenFileComparator is LocalFileComparator) {
    final current = goldenFileComparator as LocalFileComparator;
    goldenFileComparator = _TolerantComparator(current.basedir.resolve('golden_test.dart'));
  }
  await testMain();
}

class _TolerantComparator extends LocalFileComparator {
  _TolerantComparator(super.testFile);

  /// Доля отличающихся пикселей, которую не считаем изменением интерфейса.
  static const double _tolerance = 0.005;

  @override
  Future<bool> compare(Uint8List imageBytes, Uri golden) async {
    final result = await GoldenFileComparator.compareLists(
      imageBytes,
      await getGoldenBytes(golden),
    );
    if (result.passed || result.diffPercent <= _tolerance) {
      result.dispose();
      return true;
    }
    final error = await generateFailureOutput(result, golden, basedir);
    result.dispose();
    throw FlutterError(error);
  }
}
