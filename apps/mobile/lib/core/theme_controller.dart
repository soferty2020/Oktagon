import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import '../design/tokens.dart';

/// Где хранится выбор темы.
///
/// Интерфейс, как у [TokenStorage]: тесты не должны требовать нативного
/// хранилища.
abstract class ThemeModeStorage {
  Future<String?> read();

  Future<void> write(String value);
}

/// Выбор темы в хранилище платформы. Отдельная зависимость ради одной строки не
/// нужна: защищённое хранилище уже подключено для токенов.
class SecureThemeModeStorage implements ThemeModeStorage {
  SecureThemeModeStorage({FlutterSecureStorage? storage})
    : _storage =
          storage ??
          const FlutterSecureStorage(aOptions: AndroidOptions(encryptedSharedPreferences: true));

  static const _key = 'octagon.theme_mode';

  final FlutterSecureStorage _storage;

  @override
  Future<String?> read() async {
    try {
      return await _storage.read(key: _key);
    } on Exception {
      // Нет хранилища — тема как в системе, это не повод не запускаться.
      return null;
    }
  }

  @override
  Future<void> write(String value) async {
    try {
      await _storage.write(key: _key, value: value);
    } on Exception {
      // Не сохранилось — выбор действует до перезапуска.
    }
  }
}

/// Хранилище в памяти: для тестов.
class InMemoryThemeModeStorage implements ThemeModeStorage {
  String? value;

  @override
  Future<String?> read() async => value;

  @override
  Future<void> write(String value) async => this.value = value;
}

/// Выбор темы: как в системе (по умолчанию), светлая или тёмная (ADR-0023).
///
/// Тема — настройка устройства, а не аккаунта: она переживает выход и вход
/// другим пользователем и на сервер не отправляется.
class ThemeController extends ChangeNotifier {
  ThemeController({ThemeModeStorage? storage}) : _storage = storage ?? InMemoryThemeModeStorage();

  final ThemeModeStorage _storage;

  ThemeMode _mode = ThemeMode.system;

  ThemeMode get mode => _mode;

  /// Читает сохранённый выбор. До его окончания действует тема системы.
  Future<void> load() async {
    final stored = parseThemeMode(await _storage.read());
    if (stored != _mode) {
      _mode = stored;
      notifyListeners();
    }
  }

  Future<void> setMode(ThemeMode mode) async {
    if (mode == _mode) {
      return;
    }
    _mode = mode;
    notifyListeners();
    await _storage.write(mode.name);
  }
}

/// Значение из хранилища → режим. Всё незнакомое — как в системе.
ThemeMode parseThemeMode(String? value) {
  return switch (value) {
    'light' => ThemeMode.light,
    'dark' => ThemeMode.dark,
    _ => ThemeMode.system,
  };
}

/// Даёт экранам доступ к [ThemeController] (переключатель в профиле).
class ThemeScope extends InheritedNotifier<ThemeController> {
  const ThemeScope({super.key, required ThemeController controller, required super.child})
    : super(notifier: controller);

  static ThemeController? maybeOf(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<ThemeScope>()?.notifier;
}

/// Включает палитру [AppColors] по яркости активной темы.
///
/// Экраны читают цвета через статические геттеры [AppColors] и о теме не знают.
/// Поэтому при смене темы мало перестроить зависимых от `Theme` — нужно
/// перестроить всё дерево под `MaterialApp`, иначе часть виджетов останется в
/// старых цветах. Состояние экранов (вкладка, прокрутка) при этом сохраняется:
/// элементы перестраиваются, а не создаются заново.
class AppPaletteScope extends StatefulWidget {
  const AppPaletteScope({super.key, required this.child});

  final Widget child;

  @override
  State<AppPaletteScope> createState() => _AppPaletteScopeState();
}

class _AppPaletteScopeState extends State<AppPaletteScope> {
  Brightness? _brightness;

  @override
  Widget build(BuildContext context) {
    final brightness = Theme.of(context).brightness;
    if (brightness != _brightness) {
      final changed = _brightness != null;
      _brightness = brightness;
      AppColors.use(AppPalette.of(brightness));
      if (changed) {
        void rebuild(Element element) {
          element.markNeedsBuild();
          element.visitChildren(rebuild);
        }

        (context as Element).visitChildren(rebuild);
      }
    }
    return widget.child;
  }
}
