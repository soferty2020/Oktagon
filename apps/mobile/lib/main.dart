import 'dart:async';

import 'package:flutter/material.dart';

import 'app.dart';
import 'core/api_client.dart';
import 'core/refreshing_api_client.dart';
import 'core/api_config.dart';
import 'core/error_reporter.dart';
import 'core/theme_controller.dart';
import 'core/token_storage.dart';
import 'session_controllers.dart';
import 'features/attendance/attendance_repository.dart';
import 'features/home/onboarding_repository.dart';
import 'features/auth/auth_controller.dart';
import 'features/auth/auth_repository.dart';
import 'features/chat/chat_controller.dart';
import 'features/chat/chat_repository.dart';
import 'features/trainer/attendance_controller.dart';
import 'features/trainer/trainer_repository.dart';

/// Точка входа приложения.
///
/// Зависимости собираются вручную: граф маленький (клиент, хранилище,
/// репозитории, контроллеры), и подключать DI-контейнер ради десятка объектов
/// означало бы усложнять запуск без выгоды.
void main() {
  WidgetsFlutterBinding.ensureInitialized();

  final config = ApiConfig.fromEnvironment();
  final httpClient = HttpApiClient(config: config);

  // Обложки новостей (#70) лежат вне /api/v1: базой служит тот же хост без префикса.
  final mediaBase = config.baseUrl.replaceAll('/api/v1', '');

  final authController = AuthController(
    repository: AuthRepository(client: httpClient, storage: SecureTokenStorage()),
  );

  // Мониторинг ошибок (#253, ADR-0026): необработанные ошибки уходят в раздел
  // «Ошибки» админки. Клиент без продления сессии: отчёт принимается и без
  // токена, а продление ради отчёта само могло бы упасть и дать новый отчёт.
  ErrorReporter(
    client: httpClient,
    currentToken: () => authController.session?.accessToken,
    release: ErrorReporter.releaseFromEnvironment(),
  ).install();

  // Продление сессии: без него через 15 минут все экраны получали 401 и
  // показывали «не удалось загрузить» до перезапуска приложения.
  final client = RefreshingApiClient(
    inner: httpClient,
    onRefresh: authController.refreshSession,
    // Токен всегда из текущей сессии: экраны могли запомнить устаревший (#193).
    currentToken: () => authController.session?.accessToken,
  );

  // Посещаемость нужна и главной (сводка), и истории с предупреждением об
  // отсутствии: репозиторий один, запросы разные.
  final attendanceRepository = AttendanceRepository(client: client);

  // Привязка ребёнка (ADR-0015): родитель вводит код или оставляет заявку.
  final onboardingRepository = OnboardingRepository(client: client);

  // Репозитории состояния не держат и общие для всех сессий; контроллеры
  // создаются заново при каждом входе (#194).
  final trainerRepository = TrainerRepository(client: client);
  final chatRepository = ChatRepository(client: client);

  // Проверка сессии запускается до показа интерфейса: иначе у уже вошедшего
  // человека на мгновение мелькал бы экран входа.
  unawaited(authController.restore());

  // Тема (ADR-0023): до чтения сохранённого выбора — как в системе.
  final themeController = ThemeController(storage: SecureThemeModeStorage());
  unawaited(themeController.load());

  runApp(
    OctagonApp(
      authController: authController,
      sessionControllers: () => SessionControllers.create(
        client: client,
        mediaBase: mediaBase,
        attendance: attendanceRepository,
        trainer: trainerRepository,
        chat: chatRepository,
      ),
      attendanceRepository: attendanceRepository,
      onboardingRepository: onboardingRepository,
      apiClient: client,
      attendanceFactory: () => AttendanceController(repository: trainerRepository),
      chatFactory: () => ChatController(repository: chatRepository),
      themeController: themeController,
    ),
  );
}
