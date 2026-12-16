import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';

import 'app_theme.dart';
import 'core/api_client.dart';
import 'core/theme_controller.dart';
import 'features/attendance/attendance_repository.dart';
import 'features/home/onboarding_repository.dart';
import 'features/auth/auth_controller.dart';
import 'features/auth/login_screen.dart';
import 'features/auth/offline_screen.dart';
import 'features/chat/chat_controller.dart';
import 'features/owner/owner_shell.dart';
import 'features/shell/member_shell.dart';
import 'features/trainer/attendance_controller.dart';
import 'features/trainer/trainer_shell.dart';
import 'session_controllers.dart';

/// Корневой виджет приложения.
///
/// Показывает экран входа или основную часть в зависимости от состояния сессии.
/// Проверка сохраненной сессии идет при запуске: если токены есть и живы,
/// человек не должен вводить пароль каждый раз.
///
/// Контроллеры экранов создаются заново на каждую сессию ([SessionControllers]):
/// после выхода и входа другим аккаунтом на том же телефоне иначе были бы видны
/// данные прошлого пользователя (#194). Каркас ролей получает ключ по id
/// пользователя, поэтому сбрасывается и состояние виджетов: выбранная вкладка,
/// открытые экраны.
class OctagonApp extends StatefulWidget {
  const OctagonApp({
    super.key,
    required this.authController,
    required this.sessionControllers,
    required this.attendanceRepository,
    required this.onboardingRepository,
    required this.apiClient,
    required this.attendanceFactory,
    required this.chatFactory,
    this.themeController,
  });

  final AuthController authController;

  /// Создаёт контроллеры экранов для новой сессии.
  final SessionControllers Function() sessionControllers;

  /// Нужен истории посещений и предупреждению об отсутствии (H5, H6).
  final AttendanceRepository attendanceRepository;

  /// Привязка ребёнка (ADR-0015): код от тренера или заявка.
  final OnboardingRepository onboardingRepository;

  /// Нужен экрану отчётов: сводка запрашивается напрямую.
  final ApiClient apiClient;

  /// Фабрика журналов: у каждого занятия свой журнал, и состояние одного не
  /// должно переходить в другое.
  final AttendanceController Function() attendanceFactory;

  /// Фабрика переписок: у каждого диалога свое состояние.
  final ChatController Function() chatFactory;

  /// Выбор темы (ADR-0023). Без него — тема как в системе, без переключателя.
  final ThemeController? themeController;

  @override
  State<OctagonApp> createState() => _OctagonAppState();
}

class _OctagonAppState extends State<OctagonApp> {
  /// Контроллеры текущей сессии и id пользователя, для которого они созданы.
  SessionControllers? _controllers;
  String? _ownerId;

  AuthController get authController => widget.authController;

  /// Контроллеры для вошедшего пользователя: прежние, если это тот же человек
  /// (продление сессии не должно сбрасывать экраны), и новые при смене.
  SessionControllers _controllersFor(String userId) {
    final current = _controllers;
    if (current != null && _ownerId == userId) {
      return current;
    }
    // Прежние не освобождаются через dispose: их ещё могут слушать уходящие
    // виджеты и завершающиеся запросы. Без ссылок их соберёт GC.
    _ownerId = userId;
    return _controllers = widget.sessionControllers();
  }

  void _dropControllers() {
    _controllers = null;
    _ownerId = null;
  }

  /// Создаётся один раз: иначе каждый build без внешнего контроллера сбрасывал
  /// бы выбор темы.
  late final ThemeController _themeController = widget.themeController ?? ThemeController();

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(listenable: _themeController, builder: (context, _) => _app());
  }

  Widget _app() {
    return MaterialApp(
      title: 'OCTAGON',
      debugShowCheckedModeBanner: false,
      // Тёмная тема (ADR-0023): по умолчанию как в системе, выбор — в профиле.
      theme: AppTheme.light(),
      darkTheme: AppTheme.dark(),
      themeMode: _themeController.mode,
      // Палитра AppColors переключается в момент смены яркости, а не на
      // середине анимации темы: иначе экран полкадра в смешанных цветах.
      themeAnimationDuration: Duration.zero,
      builder: (context, child) => ThemeScope(
        controller: _themeController,
        child: AppPaletteScope(child: child ?? const SizedBox.shrink()),
      ),
      // Русская локаль: без неё DatePicker показывал «November 2026» и
      // неделю с воскресенья, а кнопки оставались английскими.
      locale: const Locale('ru', 'RU'),
      supportedLocales: const [Locale('ru', 'RU'), Locale('en', 'US')],
      localizationsDelegates: const [
        GlobalMaterialLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
      ],
      home: ListenableBuilder(
        listenable: authController,
        builder: (context, _) {
          final user = authController.user;
          if (authController.status != AuthStatus.authenticated || user == null) {
            _dropControllers();
          }
          return switch (authController.status) {
            AuthStatus.checking => const _SplashScreen(),
            AuthStatus.unauthenticated => LoginScreen(controller: authController),
            AuthStatus.authenticated when user != null => _authenticatedScreen(
              user.id,
              user.role,
              _controllersFor(user.id),
            ),
            AuthStatus.authenticated => LoginScreen(controller: authController),
            AuthStatus.offline => OfflineScreen(controller: authController),
          };
        },
      ),
    );
  }

  /// Экран после входа зависит от роли: приложение одно, но состав разделов
  /// разный (docs/10-mobile-app.md). Роль приходит с сервера, выбирать ее вручную
  /// нельзя.
  Widget _authenticatedScreen(String userId, String role, SessionControllers c) {
    final key = ValueKey('session:$userId');

    // Руководитель: заявки, аттестации, отчёты. Раньше он попадал в тренерский
    // каркас просто потому, что условие было `if MEMBER else Trainer`.
    if (role == 'SUPERADMIN') {
      return OwnerShell(
        key: key,
        auth: authController,
        attestations: c.attestations,
        trialRequests: c.trialRequests,
        news: c.news,
        chats: c.chats,
        chatFactory: widget.chatFactory,
        client: widget.apiClient,
      );
    }

    if (role == 'MEMBER') {
      return MemberShell(
        key: key,
        auth: authController,
        home: c.memberHome,
        schedule: c.schedule,
        news: c.news,
        sports: c.sports,
        chats: c.chats,
        attendance: widget.attendanceRepository,
        onboarding: widget.onboardingRepository,
        chatFactory: widget.chatFactory,
        childProfile: c.childProfile,
      );
    }

    return TrainerShell(
      key: key,
      auth: authController,
      day: c.trainerDay,
      calendar: c.trainerCalendar,
      students: c.trainerStudents,
      attestations: c.attestations,
      news: c.news,
      attendanceFactory: widget.attendanceFactory,
      chats: c.chats,
      chatFactory: widget.chatFactory,
    );
  }
}

/// Заставка на время проверки сессии.
class _SplashScreen extends StatelessWidget {
  const _SplashScreen();

  @override
  Widget build(BuildContext context) {
    return const Scaffold(
      body: Center(
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Text(
              'OCTAGON',
              style: TextStyle(fontSize: 28, fontWeight: FontWeight.w800, letterSpacing: 2),
            ),
            SizedBox(height: 24),
            CircularProgressIndicator(),
          ],
        ),
      ),
    );
  }
}
