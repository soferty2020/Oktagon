import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:octagon_mobile/app_theme.dart';
import 'package:octagon_mobile/core/theme_controller.dart';
import 'package:octagon_mobile/design/tokens.dart';
import 'package:octagon_mobile/features/settings/theme_selector.dart';

/// Контраст по WCAG 2.x.
double _contrast(Color a, Color b) {
  final la = a.computeLuminance();
  final lb = b.computeLuminance();
  final light = la > lb ? la : lb;
  final dark = la > lb ? lb : la;
  return (light + 0.05) / (dark + 0.05);
}

void main() {
  tearDown(() => AppColors.use(AppPalette.light));

  group('контраст текста не ниже 4,5:1 (ADR-0023)', () {
    for (final (name, palette) in [('светлая', AppPalette.light), ('тёмная', AppPalette.dark)]) {
      final pairs = <String, (Color, Color)>{
        'textPrimary / background': (palette.textPrimary, palette.background),
        'textPrimary / surface': (palette.textPrimary, palette.surface),
        'textPrimary / surfaceMuted': (palette.textPrimary, palette.surfaceMuted),
        'textSecondary / background': (palette.textSecondary, palette.background),
        'textSecondary / surface': (palette.textSecondary, palette.surface),
        'textSecondary / surfaceMuted': (palette.textSecondary, palette.surfaceMuted),
        'textTertiary / background': (palette.textTertiary, palette.background),
        'accentText / background': (palette.accentText, palette.background),
        'accentText / accentSoft': (palette.accentText, palette.accentSoft),
        'dangerText / background': (palette.dangerText, palette.background),
        'dangerText / dangerSoft': (palette.dangerText, palette.dangerSoft),
        'successText / background': (palette.successText, palette.background),
        'successText / successSoft': (palette.successText, palette.successSoft),
        'warningText / warningSoft': (palette.warningText, palette.warningSoft),
        'белый / accentFill': (Colors.white, palette.accentFill),
        'белый / dark': (Colors.white, palette.darkSurface),
      };
      for (final MapEntry(key: pair, value: (fg, bg)) in pairs.entries) {
        test('$name: $pair', () {
          final ratio = _contrast(fg, bg);
          expect(ratio, greaterThanOrEqualTo(4.5), reason: '${ratio.toStringAsFixed(2)}:1');
        });
      }
    }
  });

  test('тёмная тема Material построена на тёмной палитре', () {
    final theme = AppTheme.dark();
    expect(theme.brightness, Brightness.dark);
    expect(theme.scaffoldBackgroundColor, AppPalette.dark.background);
    expect(theme.colorScheme.onSurface, AppPalette.dark.textPrimary);
    expect(AppTheme.light().scaffoldBackgroundColor, AppPalette.light.background);
  });

  group('ThemeController', () {
    test('по умолчанию тема как в системе', () async {
      final controller = ThemeController(storage: InMemoryThemeModeStorage());
      await controller.load();
      expect(controller.mode, ThemeMode.system);
    });

    test('выбор сохраняется и читается при следующем запуске', () async {
      final storage = InMemoryThemeModeStorage();
      await ThemeController(storage: storage).setMode(ThemeMode.dark);
      expect(storage.value, 'dark');

      final next = ThemeController(storage: storage);
      await next.load();
      expect(next.mode, ThemeMode.dark);
    });

    test('незнакомое значение — тема системы', () {
      expect(parseThemeMode('blue'), ThemeMode.system);
      expect(parseThemeMode(null), ThemeMode.system);
      expect(parseThemeMode('light'), ThemeMode.light);
    });
  });

  testWidgets('переключатель меняет палитру всех экранов без потери состояния', (tester) async {
    final controller = ThemeController();

    await tester.pumpWidget(
      ListenableBuilder(
        listenable: controller,
        builder: (context, _) => MaterialApp(
          theme: AppTheme.light(),
          darkTheme: AppTheme.dark(),
          themeMode: controller.mode,
          themeAnimationDuration: Duration.zero,
          builder: (context, child) => ThemeScope(
            controller: controller,
            child: AppPaletteScope(child: child!),
          ),
          home: const _Probe(),
        ),
      ),
    );

    Color probeColor() => (tester.widget<ColoredBox>(find.byKey(const ValueKey('probe'))).color);

    expect(probeColor(), AppPalette.light.surface);
    await tester.tap(find.byKey(const ValueKey('counter')));
    await tester.pump();
    expect(find.text('1'), findsOneWidget);

    await tester.tap(find.text('Тёмная'));
    await tester.pumpAndSettle();

    expect(controller.mode, ThemeMode.dark);
    expect(probeColor(), AppPalette.dark.surface);
    // Состояние экрана пережило смену темы: элементы перестроены, а не созданы заново.
    expect(find.text('1'), findsOneWidget);

    await tester.tap(find.text('Светлая'));
    await tester.pumpAndSettle();
    expect(probeColor(), AppPalette.light.surface);
  });
}

/// Экран, который читает цвет из [AppColors] и хранит собственное состояние.
class _Probe extends StatefulWidget {
  const _Probe();

  @override
  State<_Probe> createState() => _ProbeState();
}

class _ProbeState extends State<_Probe> {
  int _count = 0;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: Column(
        children: [
          const _Surface(),
          TextButton(
            key: const ValueKey('counter'),
            onPressed: () => setState(() => _count++),
            child: Text('$_count'),
          ),
          const ThemeSelector(),
        ],
      ),
    );
  }
}

/// `const`-виджет: его build не вызвался бы при смене темы без [AppPaletteScope].
class _Surface extends StatelessWidget {
  const _Surface();

  @override
  Widget build(BuildContext context) {
    return ColoredBox(
      key: const ValueKey('probe'),
      color: AppColors.surface,
      child: const SizedBox(width: 10, height: 10),
    );
  }
}
