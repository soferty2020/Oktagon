import 'package:flutter/material.dart';

/// Палитра одной темы (ADR-0023).
///
/// Значения светлой и тёмной темы собраны в двух экземплярах, а экраны читают
/// цвета через [AppColors] и о теме не знают.
@immutable
class AppPalette {
  const AppPalette({
    required this.accent,
    required this.accentFill,
    required this.accentDark,
    required this.accentText,
    required this.accentSoft,
    required this.background,
    required this.surface,
    required this.surfaceMuted,
    required this.darkSurface,
    required this.textPrimary,
    required this.textSecondary,
    required this.textTertiary,
    required this.danger,
    required this.dangerText,
    required this.dangerSoft,
    required this.success,
    required this.successText,
    required this.successSoft,
    required this.warning,
    required this.warningText,
    required this.warningSoft,
    required this.divider,
  });

  /// Основной акцент: кнопки, активная вкладка, важные карточки.
  final Color accent;

  /// Заливка под белым текстом: кнопки, выбранные чипы, бейджи (#216).
  ///
  /// Белый на [accent] дает 2,86:1 — ниже WCAG AA (4,5:1) для обычного текста.
  /// На этом оттенке — 4,56:1, в обеих темах. Фирменный [accent] остается для
  /// иконок, полос, рамок и акцентных чисел, где текста на нем нет.
  final Color accentFill;

  /// Затемнение акцента для нажатого состояния.
  final Color accentDark;

  /// Оранжевый текстом. На белом [accent] дает 2,86:1, поэтому темнее; на
  /// тёмном фоне наоборот — светлее.
  final Color accentText;

  /// Мягкая подложка акцента: чипы, выделенные строки.
  final Color accentSoft;

  /// Фон экранов.
  final Color background;

  /// Карточки и плашки поверх фона. В светлой теме совпадает с фоном (карточку
  /// отделяет рамка), в тёмной — чуть светлее фона.
  final Color surface;

  /// Фон второстепенных блоков и полей поиска.
  final Color surfaceMuted;

  /// Тёмные поверхности: шапка тренера, сайдбар админки. Тёмные в обеих темах,
  /// поэтому это отдельный токен, а не [textPrimary].
  final Color darkSurface;

  /// Основной текст.
  final Color textPrimary;

  /// Второстепенный текст: подписи, даты.
  ///
  /// `#8A8A8F` давал 3,44:1 на белом — ниже AA для подписей 11–14 px (#216).
  /// Значение совпадает с `--color-muted` админки: 5,29:1 на белом.
  final Color textSecondary;

  /// Третичные подписи (например, «Все»).
  ///
  /// Светлее [textSecondary], но не ниже AA: 4,64:1 на белом (#216).
  final Color textTertiary;

  /// Ошибки и отсутствие: иконки, полосы, заливки.
  final Color danger;

  /// Ошибка текстом: [danger] на белом дает 3,84:1, ниже AA.
  final Color dangerText;

  /// Подложка сообщения об ошибке и статуса «не сдал».
  final Color dangerSoft;

  /// Подтвержденное присутствие: иконки, полосы, заливки.
  final Color success;

  /// Успех текстом: [success] на белом дает 3,05:1, ниже AA.
  final Color successText;

  /// Подложка статусов «активен», «сдал».
  final Color successSoft;

  /// Ожидание: предупреждения и незавершенные действия.
  final Color warning;

  /// Ожидание текстом: [warning] на белом дает 2,0:1 — только для заливок и иконок.
  final Color warningText;

  /// Подложка статусов «заморожен», «не явился».
  final Color warningSoft;

  /// Разделитель: тонкая линия между строками.
  final Color divider;

  /// Светлая тема по макету клуба.
  static const AppPalette light = AppPalette(
    accent: Color(0xFFFF6B00),
    accentFill: Color(0xFFC85000),
    accentDark: Color(0xFFE05F00),
    accentText: Color(0xFFB24A00),
    accentSoft: Color(0xFFFFF0E5),
    background: Color(0xFFFFFFFF),
    surface: Color(0xFFFFFFFF),
    surfaceMuted: Color(0xFFF4F4F6),
    darkSurface: Color(0xFF0E0E10),
    textPrimary: Color(0xFF111114),
    textSecondary: Color(0xFF6B6B72),
    textTertiary: Color(0xFF74747A),
    danger: Color(0xFFE23B3B),
    dangerText: Color(0xFFC42B2B),
    dangerSoft: Color(0xFFFDECEC),
    success: Color(0xFF2E9E5B),
    successText: Color(0xFF1E7A44),
    successSoft: Color(0xFFE8F5EE),
    warning: Color(0xFFFFA726),
    warningText: Color(0xFF8A5200),
    warningSoft: Color(0xFFFFF3E0),
    divider: Color(0xFFEDEDF0),
  );

  /// Тёмная тема (ADR-0023): фон почти чёрный, карточки чуть светлее, текст
  /// светлый, фирменный оранжевый и заливка кнопок — те же.
  static const AppPalette dark = AppPalette(
    accent: Color(0xFFFF6B00),
    accentFill: Color(0xFFC85000),
    accentDark: Color(0xFFE05F00),
    accentText: Color(0xFFFF9A52),
    accentSoft: Color(0xFF3A2210),
    background: Color(0xFF0E0E10),
    surface: Color(0xFF18181B),
    surfaceMuted: Color(0xFF232327),
    darkSurface: Color(0xFF09090B),
    textPrimary: Color(0xFFEDEDF0),
    textSecondary: Color(0xFFA1A1AA),
    textTertiary: Color(0xFF96969E),
    danger: Color(0xFFE23B3B),
    dangerText: Color(0xFFFF8A8A),
    dangerSoft: Color(0xFF341616),
    success: Color(0xFF2E9E5B),
    successText: Color(0xFF5FD394),
    successSoft: Color(0xFF12291C),
    warning: Color(0xFFFFA726),
    warningText: Color(0xFFFFC266),
    warningSoft: Color(0xFF33260F),
    divider: Color(0xFF2E2E34),
  );

  static AppPalette of(Brightness brightness) =>
      brightness == Brightness.dark ? AppPalette.dark : AppPalette.light;
}

/// Дизайн-токены приложения (по макету клуба).
///
/// Цвета, радиусы и отступы собраны в одном месте, а не задаются в каждом
/// виджете: иначе следующая правка макета превращается в поиск по всем экранам,
/// и обязательно что-то остается со старым оттенком.
///
/// Цвета берутся из активной палитры ([AppPalette.light] или [AppPalette.dark]).
/// Палитру переключает `AppPaletteScope` вместе с темой `MaterialApp`, поэтому
/// цвета — геттеры, а не константы, и в `const`-выражениях их использовать нельзя.
class AppColors {
  const AppColors._();

  static AppPalette _palette = AppPalette.light;

  /// Активная палитра.
  static AppPalette get palette => _palette;

  /// Включает палитру темы. Вызывается из `AppPaletteScope` и тестов.
  static void use(AppPalette palette) => _palette = palette;

  static Color get accent => _palette.accent;
  static Color get accentFill => _palette.accentFill;
  static Color get accentDark => _palette.accentDark;
  static Color get accentText => _palette.accentText;
  static Color get accentSoft => _palette.accentSoft;
  static Color get background => _palette.background;
  static Color get surface => _palette.surface;
  static Color get surfaceMuted => _palette.surfaceMuted;
  static Color get dark => _palette.darkSurface;
  static Color get textPrimary => _palette.textPrimary;
  static Color get textSecondary => _palette.textSecondary;
  static Color get textTertiary => _palette.textTertiary;
  static Color get danger => _palette.danger;
  static Color get dangerText => _palette.dangerText;
  static Color get dangerSoft => _palette.dangerSoft;
  static Color get success => _palette.success;
  static Color get successText => _palette.successText;
  static Color get successSoft => _palette.successSoft;
  static Color get warning => _palette.warning;
  static Color get warningText => _palette.warningText;
  static Color get warningSoft => _palette.warningSoft;
  static Color get divider => _palette.divider;
}

/// Отступы. Шаг 4: значения кратны, чтобы экраны не «плыли» друг относительно
/// друга.
class AppSpacing {
  const AppSpacing._();

  static const double xs = 4;
  static const double sm = 8;
  static const double md = 12;
  static const double lg = 16;
  static const double xl = 24;
  static const double xxl = 32;
}

/// Радиусы скруглений по макету.
class AppRadius {
  const AppRadius._();

  /// Карточки и крупные блоки.
  static const double card = 18;

  /// Кнопки и поля ввода.
  static const double control = 14;

  /// Чипы и небольшие плашки.
  static const double chip = 10;

  /// Круглые элементы (аватары).
  static const double pill = 999;
}

/// Тени. В макете они почти незаметны: карточки отделяются фоном, а не тенью.
/// Намеренно мягкая тень, чтобы не спорить с макетом.
class AppShadows {
  const AppShadows._();

  static const List<BoxShadow> card = [
    BoxShadow(color: Color(0x0A000000), blurRadius: 16, offset: Offset(0, 4)),
  ];
}
