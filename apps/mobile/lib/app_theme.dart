import 'package:flutter/material.dart';

import 'design/tokens.dart';

/// Оформление приложения по макету клуба.
///
/// Акцент — насыщенный оранжевый, фон белый, тёмные элементы почти чёрные.
/// Тема задается в одном месте: экраны не должны задавать цвета сами, иначе при
/// смене макета придется править каждый экран.
class AppTheme {
  const AppTheme._();

  /// Фирменный оранжевый (совпадает с `AppColors.accent`).
  static const Color brandOrange = AppColors.accent;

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

  static ThemeData light() {
    final colorScheme =
        ColorScheme.fromSeed(seedColor: AppColors.accent, brightness: Brightness.light).copyWith(
          primary: AppColors.accent,
          onPrimary: Colors.white,
          surface: AppColors.background,
          onSurface: AppColors.textPrimary,
          error: AppColors.danger,
        );

    return ThemeData(
      useMaterial3: true,
      colorScheme: colorScheme,
      scaffoldBackgroundColor: AppColors.background,
      // Шрифт задаётся глобально: без этого экраны, которые не указывают
      // семейство явно, брали системный Roboto, а на прошивках без него для
      // кириллицы подставлялся Noto Serif — текст с засечками.
      fontFamily: 'Inter',
      fontFamilyFallback: const ['Roboto', 'Noto Sans'],

      appBarTheme: const AppBarTheme(
        backgroundColor: AppColors.background,
        foregroundColor: AppColors.textPrimary,
        elevation: 0,
        scrolledUnderElevation: 0,
        centerTitle: false,
        titleTextStyle: TextStyle(
          color: AppColors.textPrimary,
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
          backgroundColor: AppColors.accentFill,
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
          foregroundColor: AppColors.textPrimary,
          minimumSize: const Size.fromHeight(52),
          textStyle: const TextStyle(
            fontFamily: 'Inter',
            fontFamilyFallback: ['Roboto', 'Noto Sans'],
            fontSize: 16,
          ),
          side: const BorderSide(color: AppColors.divider),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(AppRadius.control)),
        ),
      ),

      textButtonTheme: TextButtonThemeData(
        style: TextButton.styleFrom(foregroundColor: AppColors.accent),
      ),

      // Поля ввода: серый фон, без рамки в спокойном состоянии — как в макете.
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: AppColors.surfaceMuted,
        contentPadding: const EdgeInsets.symmetric(
          horizontal: AppSpacing.lg,
          vertical: AppSpacing.md,
        ),
        hintStyle: const TextStyle(color: AppColors.textSecondary),
        labelStyle: const TextStyle(color: AppColors.textSecondary),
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
          borderSide: const BorderSide(color: AppColors.accent, width: 1.5),
        ),
      ),

      cardTheme: CardThemeData(
        color: AppColors.background,
        elevation: 0,
        margin: EdgeInsets.zero,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(AppRadius.card),
          side: const BorderSide(color: AppColors.divider),
        ),
      ),

      // Нижняя навигация: белая, активная иконка оранжевая, подписи мелкие.
      navigationBarTheme: NavigationBarThemeData(
        backgroundColor: AppColors.background,
        indicatorColor: Colors.transparent,
        elevation: 0,
        height: 64,
        labelBehavior: NavigationDestinationLabelBehavior.alwaysShow,
        iconTheme: WidgetStateProperty.resolveWith((states) {
          final selected = states.contains(WidgetState.selected);
          return IconThemeData(
            size: 24,
            color: selected ? AppColors.accent : AppColors.textSecondary,
          );
        }),
        labelTextStyle: WidgetStateProperty.resolveWith((states) {
          final selected = states.contains(WidgetState.selected);
          return TextStyle(
            fontSize: 11,
            fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
            color: selected ? AppColors.accent : AppColors.textSecondary,
          );
        }),
      ),

      dividerTheme: const DividerThemeData(color: AppColors.divider, thickness: 1, space: 1),

      // Заголовки: по макету крупные и плотные, без засечек.
      textTheme: const TextTheme(
        headlineLarge: TextStyle(
          fontSize: 28,
          fontWeight: FontWeight.w800,
          color: AppColors.textPrimary,
          height: 1.15,
        ),
        headlineMedium: TextStyle(
          fontSize: 24,
          fontWeight: FontWeight.w700,
          color: AppColors.textPrimary,
        ),
        // headlineSmall раньше не задавался и брал вес 400 из Material 3: заголовки
        // экранов руководителя и «Профиля» выглядели тоньше остальных (#218).
        headlineSmall: TextStyle(
          fontSize: 24,
          fontWeight: FontWeight.w700,
          color: AppColors.textPrimary,
        ),
        titleLarge: TextStyle(
          fontSize: 20,
          fontWeight: FontWeight.w700,
          color: AppColors.textPrimary,
        ),
        titleMedium: TextStyle(
          fontSize: 16,
          fontWeight: FontWeight.w600,
          color: AppColors.textPrimary,
        ),
        bodyLarge: TextStyle(fontSize: 16, color: AppColors.textPrimary),
        bodyMedium: TextStyle(fontSize: 14, color: AppColors.textPrimary),
        bodySmall: TextStyle(fontSize: 12, color: AppColors.textSecondary),
      ),
    );
  }
}
