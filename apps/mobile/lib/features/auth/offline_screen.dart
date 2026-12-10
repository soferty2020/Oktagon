import 'package:flutter/material.dart';

import 'auth_controller.dart';

/// Экран «нет связи» при запуске (#192).
///
/// Сохраненная сессия есть, но сервер не ответил. Экран входа здесь был бы
/// неверным: токены живы, и человек ввел бы пароль зря, а без сети вход все
/// равно не пройдет. Поэтому главное действие — повторить, а смена аккаунта —
/// второстепенное.
class OfflineScreen extends StatelessWidget {
  const OfflineScreen({super.key, required this.controller});

  final AuthController controller;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(Icons.cloud_off_outlined, size: 48),
                const SizedBox(height: 16),
                Text(
                  'Нет связи с сервером',
                  style: theme.textTheme.titleLarge,
                  textAlign: TextAlign.center,
                ),
                const SizedBox(height: 8),
                Text(
                  controller.error ?? 'Проверьте соединение и повторите.',
                  style: theme.textTheme.bodyMedium,
                  textAlign: TextAlign.center,
                ),
                const SizedBox(height: 24),
                FilledButton(
                  onPressed: controller.busy ? null : controller.restore,
                  child: const Text('Повторить'),
                ),
                const SizedBox(height: 8),
                TextButton(
                  onPressed: controller.busy ? null : controller.logout,
                  child: const Text('Войти в другой аккаунт'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
