import 'package:flutter/material.dart';

import 'design/tokens.dart';

/// Оформление приложения по макету клуба.
///
/// Акцент — насыщенный оранжевый, фон белый, тёмные элементы почти чёрные.
/// Тема задается в одном месте: экраны не должны задавать цвета сами, иначе при
/// смене макета придется править каждый экран.
class AppTheme {
  const AppTheme._();

  /// Фирменный оранжевый (совпадает с `AppColors.accent`, одинаков в обеих темах).
  static const Color brandOrange = Color(0xFFFF6B00);

  /// Кнопка по ширине содержимого для строки или `Wrap` (#213).
  ///
  /// Тема задает кнопкам `minimumSize: Size.fromHeight(52)`, то есть бесконечную
  /// минимальную ширину: в колонке кнопка растягивается на всю ширину, как в
  /// макете. Внутри `Row` такая кнопка забирает всю строку и уезжает за край, а
  /// соседний `Expanded` сжимается до нуля. Там нужен этот стиль: высота 44 —
  /// минимальная цель касания, ширина — по тексту.
  static const ButtonStyle compactButton = ButtonStyle(
    minimumSize: WidgetStatePropertyAll(Size(0, 44)),
    padding: WidgetStatePropertyAll(EdgeInsets.symmetric(horizontal: 16)),
  );

  static ThemeData light() => _build(AppPalette.light, Brightness.light);

  /// Тёмная тема (ADR-0023): те же правила, палитра [AppPalette.dark].
  static ThemeData dark() => _build(AppPalette.dark, Brightness.dark);

  static ThemeData _build(AppPalette p, Brightness brightness) {
    final colorScheme = ColorScheme.fromSeed(seedColor: p.accent, brightness: brightness).copyWith(
      primary: p.accent,
      onPrimary: Colors.white,
      surface: p.background,
      onSurface: p.textPrimary,
      error: p.danger,
      surfaceContainerHighest: p.surfaceMuted,
      outline: p.divider,
    );

    return ThemeData(
      useMaterial3: true,
      brightness: brightness,
      colorScheme: colorScheme,
      scaffoldBackgroundColor: p.background,
      // Шрифт задаётся глобально: без этого экраны, которые не указывают
      // семейство явно, брали системный Roboto, а на прошивках без него для
      // кириллицы подставлялся Noto Serif — текст с засечками.
      fontFamily: 'Inter',
      fontFamilyFallback: const ['Roboto', 'Noto Sans'],

      appBarTheme: AppBarTheme(
        backgroundColor: p.background,
        foregroundColor: p.textPrimary,
        elevation: 0,
        scrolledUnderElevation: 0,
        centerTitle: false,
        titleTextStyle: TextStyle(
          color: p.textPrimary,
          fontSize: 22,
          fontWeight: FontWeight.w700,
          fontFamily: 'Inter',
          fontFamilyFallback: ['Roboto', 'Noto Sans'],
        ),
      ),

      // Кнопки: оранжевая заливка, белый текст, высота 52 — по макету кнопки
      // крупные, чтобы попадать пальцем. Шрифт задан явно: ButtonStyle.textStyle
      // не наследует текстовую тему, и без семейства текст кнопки рисуется
      // другим шрифтом, чем остальной экран.
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          backgroundColor: p.accentFill,
          foregroundColor: Colors.white,
          minimumSize: const Size.fromHeight(52),
          textStyle: const TextStyle(
            fontFamily: 'Inter',
            fontFamilyFallback: ['Roboto', 'Noto Sans'],
            fontSize: 16,
            fontWeight: FontWeight.w600,
          ),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(AppRadius.control)),
        ),
      ),

      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: p.textPrimary,
          minimumSize: const Size.fromHeight(52),
          textStyle: const TextStyle(
            fontFamily: 'Inter',
            fontFamilyFallback: ['Roboto', 'Noto Sans'],
            fontSize: 16,
          ),
          side: BorderSide(color: p.divider),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(AppRadius.control)),
        ),
      ),

      textButtonTheme: TextButtonThemeData(style: TextButton.styleFrom(foregroundColor: p.accent)),

      // Поля ввода: серый фон, без рамки в спокойном состоянии — как в макете.
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: p.surfaceMuted,
        contentPadding: const EdgeInsets.symmetric(
          horizontal: AppSpacing.lg,
          vertical: AppSpacing.md,
        ),
        hintStyle: TextStyle(color: p.textSecondary),
        labelStyle: TextStyle(color: p.textSecondary),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(AppRadius.control),
          borderSide: BorderSide.none,
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(AppRadius.control),
          borderSide: BorderSide.none,
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(AppRadius.control),
          borderSide: BorderSide(color: p.accent, width: 1.5),
        ),
      ),

      cardTheme: CardThemeData(
        color: p.background,
        elevation: 0,
        margin: EdgeInsets.zero,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(AppRadius.card),
          side: BorderSide(color: p.divider),
        ),
      ),

      // Нижняя навигация: белая, активная иконка оранжевая, подписи мелкие.
      navigationBarTheme: NavigationBarThemeData(
        backgroundColor: p.background,
        indicatorColor: Colors.transparent,
        elevation: 0,
        height: 64,
        labelBehavior: NavigationDestinationLabelBehavior.alwaysShow,
        iconTheme: WidgetStateProperty.resolveWith((states) {
          final selected = states.contains(WidgetState.selected);
          return IconThemeData(size: 24, color: selected ? p.accent : p.textSecondary);
        }),
        labelTextStyle: WidgetStateProperty.resolveWith((states) {
          final selected = states.contains(WidgetState.selected);
          return TextStyle(
            fontSize: 11,
            fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
            color: selected ? p.accent : p.textSecondary,
          );
        }),
      ),

      dividerTheme: DividerThemeData(color: p.divider, thickness: 1, space: 1),

      // Заголовки: по макету крупные и плотные, без засечек.
      textTheme: TextTheme(
        headlineLarge: TextStyle(
          fontSize: 28,
          fontWeight: FontWeight.w800,
          color: p.textPrimary,
          height: 1.15,
        ),
        headlineMedium: TextStyle(fontSize: 24, fontWeight: FontWeight.w700, color: p.textPrimary),
        // headlineSmall раньше не задавался и брал вес 400 из Material 3: заголовки
        // экранов руководителя и «Профиля» выглядели тоньше остальных (#218).
        headlineSmall: TextStyle(fontSize: 24, fontWeight: FontWeight.w700, color: p.textPrimary),
        titleLarge: TextStyle(fontSize: 20, fontWeight: FontWeight.w700, color: p.textPrimary),
        titleMedium: TextStyle(fontSize: 16, fontWeight: FontWeight.w600, color: p.textPrimary),
        bodyLarge: TextStyle(fontSize: 16, color: p.textPrimary),
        bodyMedium: TextStyle(fontSize: 14, color: p.textPrimary),
        bodySmall: TextStyle(fontSize: 12, color: p.textSecondary),
      ),
    );
  }
}
