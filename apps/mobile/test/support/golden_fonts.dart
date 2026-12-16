import 'dart:io';

import 'package:flutter/services.dart';

/// Загрузка шрифтов для golden-скриншотов.
///
/// Без этого Flutter в тестах рисует текст прямоугольниками (тестовый шрифт Ahem),
/// а иконки — квадратами, и скриншот не показывает реальный интерфейс. Один
/// helper на все файлы: иначе легко получить читаемый текст в одном файле и
/// прямоугольники в другом.
///
/// Шрифты берутся только из репозитория и из Flutter SDK, не из системы (#263):
/// раньше текст рисовался системным Segoe UI с Windows, и на Linux эталоны не
/// воспроизводились, поэтому в CI golden-тесты пропускались. Теперь на любой
/// платформе рисуется тот же Inter, что и в приложении (`pubspec.yaml`).
Future<void> loadGoldenFonts() async {
  // Inter — основной шрифт темы (AppTheme). Все начертания в одном семействе:
  // FontLoader сам подбирает нужную жирность.
  await _loadFamily('Inter', [
    for (final weight in ['Regular', 'Medium', 'SemiBold', 'Bold', 'ExtraBold'])
      File('assets/fonts/Inter-$weight.ttf'),
  ]);

  final materialFonts = _materialFontsDir();

  // Roboto — запасной шрифт темы (`fontFamilyFallback`): им Material рисует
  // то, чего нет в Inter.
  await _loadFamily('Roboto', [
    for (final weight in ['Regular', 'Medium', 'Bold']) File('$materialFonts/Roboto-$weight.ttf'),
  ]);

  await _loadFamily('MaterialIcons', [File('$materialFonts/MaterialIcons-Regular.otf')]);
}

/// Каталог шрифтов Material из кэша Flutter SDK, которым запущены тесты.
///
/// `flutter test` запускает `flutter_tester` из
/// `<sdk>/bin/cache/artifacts/engine/<платформа>/`, отсюда и путь к SDK.
String _materialFontsDir() {
  final root =
      Platform.environment['FLUTTER_ROOT'] ??
      File(Platform.resolvedExecutable).parent.parent.parent.parent.parent.parent.path;
  final dir = '$root/bin/cache/artifacts/material_fonts';
  if (!Directory(dir).existsSync()) {
    throw StateError(
      'Нет шрифтов Material в $dir: golden-скриншоты без них не совпадут с эталонами',
    );
  }
  return dir;
}

Future<void> _loadFamily(String family, List<File> files) async {
  final loader = FontLoader(family);
  for (final file in files) {
    if (!file.existsSync()) {
      throw StateError('Нет шрифта ${file.path}: golden-скриншоты не совпадут с эталонами');
    }
    // Копия байтов через Uint8List.fromList: у прочитанных байтов ненулевой offset,
    // и FontLoader такой шрифт молча не применяет.
    final bytes = Uint8List.fromList(file.readAsBytesSync());
    loader.addFont(Future.value(ByteData.view(bytes.buffer)));
  }
  await loader.load();
}
