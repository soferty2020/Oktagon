import 'package:flutter/material.dart';

import '../../core/theme_controller.dart';
import '../../design/tokens.dart';

/// Выбор темы оформления: как в системе, светлая, тёмная (ADR-0023).
///
/// Без [ThemeScope] выше по дереву (например, в тестах отдельного экрана) не
/// показывается.
class ThemeSelector extends StatelessWidget {
  const ThemeSelector({super.key});

  @override
  Widget build(BuildContext context) {
    final controller = ThemeScope.maybeOf(context);
    if (controller == null) {
      return const SizedBox.shrink();
    }

    // Без иконок: на ширине 360–390 «Системная» с иконкой переносилась.
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text('Тема оформления', style: TextStyle(fontSize: 13, color: AppColors.textSecondary)),
        const SizedBox(height: AppSpacing.sm),
        SizedBox(
          width: double.infinity,
          child: SegmentedButton<ThemeMode>(
            showSelectedIcon: false,
            style: ButtonStyle(
              backgroundColor: WidgetStateProperty.resolveWith(
                (states) => states.contains(WidgetState.selected)
                    ? AppColors.accentSoft
                    : AppColors.surface,
              ),
              foregroundColor: WidgetStateProperty.resolveWith(
                (states) => states.contains(WidgetState.selected)
                    ? AppColors.accentText
                    : AppColors.textPrimary,
              ),
              side: WidgetStatePropertyAll(BorderSide(color: AppColors.divider)),
            ),
            segments: const [
              ButtonSegment(value: ThemeMode.system, label: Text('Системная')),
              ButtonSegment(value: ThemeMode.light, label: Text('Светлая')),
              ButtonSegment(value: ThemeMode.dark, label: Text('Тёмная')),
            ],
            selected: {controller.mode},
            onSelectionChanged: (selection) => controller.setMode(selection.first),
          ),
        ),
      ],
    );
  }
}
