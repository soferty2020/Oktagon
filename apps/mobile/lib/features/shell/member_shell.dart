import 'package:flutter/material.dart';

import '../../core/api_exception.dart';
import '../../design/tokens.dart';
import '../../widgets/athlete_avatar.dart';
import '../attendance/attendance_history_controller.dart';
import '../attendance/attendance_history_screen.dart';
import '../attendance/attendance_repository.dart';
import '../home/onboarding_repository.dart';
import '../auth/auth_controller.dart';
import '../chat/chat_controller.dart';
import '../chat/chat_screen.dart';
import '../child_profile/child_profile_repository.dart';
import '../child_profile/child_profile_screen.dart';
import '../chat/chats_controller.dart';
import '../chat/chats_screen.dart';
import '../chat/new_direct_chat_screen.dart' show describeChatStartError;
import '../home/member_home_controller.dart';
import '../home/member_home_screen.dart';
import '../news/news_controller.dart';
import '../news/news_screen.dart';
import '../sports/sports_controller.dart';
import '../sports/sports_screen.dart';
import '../profile/profile_screen.dart';
import '../schedule/schedule_controller.dart';
import '../schedule/schedule_screen.dart';

/// Основной каркас участника с нижней навигацией (docs/10-mobile-app.md).
///
/// Состав вкладок по макету: Главная, Расписание, Новости, Чат, Профиль.
///
/// Экраны держатся в `IndexedStack`: при переключении вкладок состояние не
/// теряется, и возврат на главную не перезагружает данные заново.
class MemberShell extends StatefulWidget {
  const MemberShell({
    super.key,
    required this.auth,
    required this.home,
    required this.schedule,
    required this.news,
    required this.sports,
    required this.chats,
    required this.attendance,
    this.onboarding,
    required this.chatFactory,
    this.childProfile,
  });

  final AuthController auth;
  final MemberHomeController home;
  final ScheduleController schedule;
  final NewsController news;

  /// Мероприятия ребёнка: аттестации и соревнования (#41).
  final SportsController sports;
  final ChatsController chats;

  /// Нужен истории посещений и предупреждению об отсутствии (H5, H6).
  final AttendanceRepository attendance;

  /// Привязка ребёнка (ADR-0015): нужна, когда детей ещё нет.
  final OnboardingRepository? onboarding;

  /// Переписка создается на каждый диалог: состояние одной не должно переходить
  /// в другую.
  final ChatController Function() chatFactory;

  /// Профиль ребёнка и фото (ADR-0027); без него профиль не открывается.
  final ChildProfileRepository? childProfile;

  @override
  State<MemberShell> createState() => _MemberShellState();
}

class _MemberShellState extends State<MemberShell> with WidgetsBindingObserver {
  int _index = 0;

  /// Когда приложение ушло в фон: по нему понятно, насколько устарели данные.
  DateTime? _pausedAt;

  /// Сколько приложение может пробыть в фоне, прежде чем данные обновятся при
  /// возврате.
  static const Duration _staleAfter = Duration(minutes: 2);

  static const int _scheduleTab = 1;
  static const int _sportsTab = 2;

  /// Выбранный спортсмен на момент последней проверки: по его смене понятно,
  /// что привязали ребёнка или родитель переключил детей.
  String? _lastAthleteId;

  /// Индекс вкладки «Чат» в нижней навигации.
  static const int _chatTab = 3;

  @override
  void initState() {
    super.initState();
    _lastAthleteId = widget.home.selected?.id;
    widget.home.addListener(_onHomeChanged);
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    widget.home.removeListener(_onHomeChanged);
    super.dispose();
  }

  /// Возврат в приложение после долгого перерыва: расписание, чаты и главная
  /// могли измениться (занятие отменили или перенесли, добавили в группу, пришло
  /// сообщение), а загружались они при входе.
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.paused) {
      _pausedAt = DateTime.now();
      return;
    }
    if (state != AppLifecycleState.resumed) {
      return;
    }
    final pausedAt = _pausedAt;
    _pausedAt = null;
    if (pausedAt != null && DateTime.now().difference(pausedAt) >= _staleAfter) {
      _refreshAll();
    }
  }

  void _refreshAll() {
    final token = widget.auth.session?.accessToken;
    if (token == null) {
      return;
    }
    widget.home.retry();
    widget.chats.refresh();
    widget.sports.load(token, silent: true);
    widget.schedule.load(token: token, groupId: widget.home.group?.id, silent: true);
  }

  /// Состав чатов зависит от детей и их групп. Список грузится один раз при
  /// входе, поэтому после привязки ребёнка чат группы без обновления не
  /// появлялся до перезапуска приложения.
  void _onHomeChanged() {
    final id = widget.home.selected?.id;
    if (id != _lastAthleteId) {
      _lastAthleteId = id;
      widget.chats.refresh();
    }
  }

  void _selectTab(int index) {
    final changed = index != _index;
    setState(() => _index = index);
    if (!changed) {
      return;
    }
    // Тихое обновление при заходе во вкладку: экран не мигает, а отмены и
    // переносы занятий, новые чаты и мероприятия подтягиваются.
    final token = widget.auth.session?.accessToken;
    switch (index) {
      case _scheduleTab when token != null:
        widget.schedule.load(token: token, groupId: widget.home.group?.id, silent: true);
      case _sportsTab when token != null:
        widget.sports.load(token, silent: true);
      case _chatTab:
        widget.chats.refresh();
    }
  }

  /// История посещений открывается отдельным экраном: в нижнюю навигацию она не
  /// помещается (вкладок пять), а нужна точечно.
  Future<void> _openHistory(String? athleteId, String athleteName) async {
    if (athleteId == null) {
      return;
    }

    final controller = AttendanceHistoryController(repository: widget.attendance);

    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (context) => AttendanceHistoryScreen(
          auth: widget.auth,
          controller: controller,
          athleteId: athleteId,
          athleteName: athleteName,
        ),
      ),
    );
  }

  /// Профиль выбранного ребёнка (ADR-0027).
  Future<void> _openProfile() async {
    final repository = widget.childProfile;
    final selected = widget.home.selected;
    if (repository == null || selected == null) {
      return;
    }

    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (context) => ChildProfileScreen(
          auth: widget.auth,
          repository: repository,
          athleteId: selected.id,
          sports: widget.sports.repository,
          attendance: widget.home.attendance,
          paymentStatus: widget.home.paymentStatus,
          // Новое фото должно появиться и на главной.
          onPhotoChanged: widget.home.retry,
          onOpenAttendance: () => _openHistory(selected.id, selected.firstName),
          onWriteTrainer: _writeTrainer,
        ),
      ),
    );
  }

  /// Личный диалог с тренером из профиля ребёнка (BR-012, #195).
  Future<void> _writeTrainer(String trainerUserId) async {
    final token = widget.auth.session?.accessToken;
    final userId = widget.auth.user?.id;
    if (token == null || userId == null) {
      return;
    }

    try {
      final conversation = await widget.chats.repository.startDirect(
        token: token,
        userId: trainerUserId,
        currentUserId: userId,
      );
      final chat = widget.chatFactory();
      await chat.load(token: token, conversationId: conversation.id, currentUserId: userId);
      if (!mounted) {
        return;
      }
      await Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (context) =>
              ChatScreen(auth: widget.auth, controller: chat, title: conversation.title),
        ),
      );
    } on ApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(describeChatStartError(error))));
      }
    }
  }

  /// Новости открываются с главной («Новости клуба», «Все» и быстрое действие),
  /// а не отдельной вкладкой (#218): шесть вкладок не помещались, подпись
  /// «Расписание» переносилась на две строки.
  Future<void> _openNews() {
    return Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (context) => Scaffold(
          appBar: AppBar(),
          body: NewsScreen(auth: widget.auth, controller: widget.news),
        ),
      ),
    );
  }

  /// Фото на главной: через репозиторий профиля, с токеном (ADR-0027).
  PhotoLoader? get _loadPhoto {
    final repository = widget.childProfile;
    if (repository == null) {
      return null;
    }
    return (url) {
      final token = widget.auth.session?.accessToken;
      if (token == null) {
        return Future.error(const ApiException(code: 'UNAUTHORIZED', message: 'Нет сессии'));
      }
      return repository.photo(token, url);
    };
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: ListenableBuilder(
          listenable: widget.home,
          builder: (context, _) {
            final selected = widget.home.selected;

            return IndexedStack(
              index: _index,
              children: [
                MemberHomeContent(
                  auth: widget.auth,
                  controller: widget.home,
                  onboarding: widget.onboarding,
                  onOpenSchedule: () => setState(() => _index = 1),
                  onOpenNews: _openNews,
                  onOpenAttendance: () => _openHistory(selected?.id, selected?.firstName ?? ''),
                  onOpenProfile: widget.childProfile == null ? null : _openProfile,
                  loadPhoto: _loadPhoto,
                ),
                ScheduleScreen(
                  auth: widget.auth,
                  controller: widget.schedule,
                  attendance: widget.attendance,
                  athleteId: selected?.id,
                  athleteName: selected?.firstName ?? '',
                  groupId: widget.home.group?.id,
                  refreshKey: '${selected?.id ?? ''}:${widget.home.group?.id ?? ''}',
                ),
                SportsScreen(auth: widget.auth, controller: widget.sports),
                ChatsScreen(
                  auth: widget.auth,
                  controller: widget.chats,
                  chatFactory: widget.chatFactory,
                  // Родитель начинает личный диалог с тренером (BR-012, #195).
                  canStartDirect: true,
                ),
                ProfileScreen(auth: widget.auth),
              ],
            );
          },
        ),
      ),
      bottomNavigationBar: ListenableBuilder(
        listenable: widget.chats,
        builder: (context, _) {
          final unread = widget.chats.unreadTotal;

          return NavigationBar(
            selectedIndex: _index,
            onDestinationSelected: _selectTab,
            destinations: [
              const NavigationDestination(
                icon: Icon(Icons.home_outlined),
                selectedIcon: Icon(Icons.home),
                label: 'Главная',
              ),
              const NavigationDestination(
                icon: Icon(Icons.calendar_month_outlined),
                selectedIcon: Icon(Icons.calendar_month),
                label: 'Расписание',
              ),
              // Спорт: аттестации и соревнования ребёнка. Родитель только смотрит,
              // записи здесь нет — её оформляет тренер.
              const NavigationDestination(
                icon: Icon(Icons.sports_martial_arts_outlined),
                selectedIcon: Icon(Icons.sports_martial_arts),
                label: 'Спорт',
              ),
              NavigationDestination(
                // Значок с числом непрочитанных: иначе новое сообщение
                // обнаруживается только при заходе в раздел.
                icon: _ChatIcon(unread: unread),
                selectedIcon: _ChatIcon(unread: unread),
                label: 'Чат',
              ),
              const NavigationDestination(
                icon: Icon(Icons.person_outline),
                selectedIcon: Icon(Icons.person),
                label: 'Профиль',
              ),
            ],
          );
        },
      ),
    );
  }
}

class _ChatIcon extends StatelessWidget {
  const _ChatIcon({required this.unread});

  final int unread;

  @override
  Widget build(BuildContext context) {
    final icon = Icon(unread > 0 ? Icons.chat_bubble : Icons.chat_bubble_outline);

    if (unread == 0) {
      return icon;
    }

    return Badge(
      label: Text(unread > 9 ? '9+' : '$unread'),
      backgroundColor: AppColors.accentFill,
      child: icon,
    );
  }
}
