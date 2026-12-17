import 'package:flutter/material.dart';

import '../../app_theme.dart';
import '../../design/tokens.dart';
import '../attestations/attestation_controller.dart';
import '../attestations/attestations_screen.dart';
import '../auth/auth_controller.dart';
import '../chat/chat_controller.dart';
import '../chat/chats_controller.dart';
import '../chat/chats_screen.dart';
import '../news/news_controller.dart';
import '../news/news_screen.dart';
import 'attendance_controller.dart';
import 'trainer_calendar_controller.dart';
import 'trainer_calendar_screen.dart';
import 'trainer_day_controller.dart';
import 'trainer_more_screen.dart';
import 'trainer_students_controller.dart';
import 'trainer_students_screen.dart';
import 'trainer_today_screen.dart';

/// Каркас приложения тренера (H10).
///
/// Тёмная шапка по макету: у тренера она визуально отделяет рабочий интерфейс от
/// клиентского приложения участника. Навигация: Сегодня, Календарь, Ученики, Ещё.
/// «Уведомлений» нет: отдельного раздела в API пока нет, а пустая вкладка
/// выглядела бы сломанной.
class TrainerShell extends StatefulWidget {
  const TrainerShell({
    super.key,
    required this.auth,
    required this.day,
    required this.calendar,
    required this.students,
    required this.attestations,
    required this.news,
    required this.attendanceFactory,
    required this.chats,
    required this.chatFactory,
  });

  final AuthController auth;
  final TrainerDayController day;
  final TrainerCalendarController calendar;
  final TrainerStudentsController students;

  /// Аттестации: допуск и итог в зале. Раньше это было только в веб-админке,
  /// хотя экзамен проходит там, где тренер стоит с телефоном.
  final AttestationController attestations;
  final NewsController news;

  /// Журнал создается на каждое занятие: состояние одного журнала нельзя
  /// переиспользовать для другого.
  final AttendanceController Function() attendanceFactory;

  /// Чаты (#195): тренер отвечает родителям с телефона, а не только из админки.
  final ChatsController chats;
  final ChatController Function() chatFactory;

  @override
  State<TrainerShell> createState() => _TrainerShellState();
}

class _TrainerShellState extends State<TrainerShell> with WidgetsBindingObserver {
  int _index = 0;

  /// Когда приложение ушло в фон: по нему понятно, насколько устарели данные.
  DateTime? _pausedAt;

  /// Сколько приложение может пробыть в фоне, прежде чем данные обновятся при
  /// возврате.
  static const Duration _staleAfter = Duration(minutes: 2);

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  /// Возврат после перерыва: «Сегодня» после полуночи должно показать новый день,
  /// а группы, ученики и чаты — новые назначения и сообщения.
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
      widget.day.refresh();
      widget.calendar.refresh();
      widget.students.refresh();
      widget.chats.refresh();
    }
  }

  /// Тихое обновление при заходе во вкладку.
  void _selectTab(int index) {
    final changed = index != _index;
    setState(() => _index = index);
    if (!changed) {
      return;
    }
    switch (index) {
      case 0:
        widget.day.refresh();
      case 1:
        widget.calendar.refresh();
      case 2:
        widget.students.refresh();
      case 4:
        // Значок непрочитанных на «Ещё» должен быть свежим.
        widget.chats.refresh();
    }
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    // Список чатов грузится сразу: иначе число непрочитанных на «Ещё» появлялось
    // бы только после захода в раздел.
    final token = widget.auth.session?.accessToken;
    final userId = widget.auth.user?.id;
    if (token != null && userId != null) {
      widget.chats.load(token: token, currentUserId: userId);
    }
  }

  Future<void> _openChats() async {
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (context) => Scaffold(
          appBar: AppBar(
            backgroundColor: AppColors.dark,
            foregroundColor: Colors.white,
            title: const Text('Чаты'),
          ),
          body: SafeArea(
            child: ChatsScreen(
              auth: widget.auth,
              controller: widget.chats,
              chatFactory: widget.chatFactory,
            ),
          ),
        ),
      ),
    );
    // Прочитанное сдвинуло счётчики: значок на «Ещё» должен их отразить.
    await widget.chats.refresh();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        backgroundColor: AppColors.dark,
        foregroundColor: Colors.white,
        title: const _Logo(),
        titleTextStyle: const TextStyle(color: Colors.white),
        actions: [
          IconButton(
            tooltip: 'Новости',
            icon: const Icon(Icons.campaign_outlined, color: Colors.white, size: 22),
            onPressed: () => Navigator.of(context).push(
              MaterialPageRoute<void>(
                builder: (context) => Scaffold(
                  body: SafeArea(
                    child: Column(
                      children: [
                        AppBar(
                          backgroundColor: AppColors.dark,
                          foregroundColor: Colors.white,
                          leading: IconButton(
                            icon: const Icon(Icons.arrow_back),
                            onPressed: () => Navigator.of(context).maybePop(),
                          ),
                          title: const Text('Новости'),
                        ),
                        Expanded(
                          child: NewsScreen(auth: widget.auth, controller: widget.news),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
      body: SafeArea(
        child: IndexedStack(
          index: _index,
          children: [
            TrainerTodayScreen(
              auth: widget.auth,
              controller: widget.day,
              attendanceFactory: widget.attendanceFactory,
            ),
            TrainerCalendarScreen(auth: widget.auth, controller: widget.calendar),
            TrainerStudentsScreen(auth: widget.auth, controller: widget.students),
            AttestationsScreen(auth: widget.auth, controller: widget.attestations),
            TrainerMoreScreen(auth: widget.auth, chats: widget.chats, onOpenChats: _openChats),
          ],
        ),
      ),
      bottomNavigationBar: ListenableBuilder(
        listenable: widget.chats,
        builder: (context, _) => NavigationBar(
          selectedIndex: _index,
          onDestinationSelected: _selectTab,
          destinations: [
            const NavigationDestination(
              icon: Icon(Icons.today_outlined),
              selectedIcon: Icon(Icons.today),
              label: 'Сегодня',
            ),
            const NavigationDestination(
              icon: Icon(Icons.calendar_month_outlined),
              selectedIcon: Icon(Icons.calendar_month),
              label: 'Календарь',
            ),
            const NavigationDestination(
              icon: Icon(Icons.people_outline),
              selectedIcon: Icon(Icons.people),
              label: 'Ученики',
            ),
            const NavigationDestination(
              icon: Icon(Icons.sports_martial_arts_outlined),
              selectedIcon: Icon(Icons.sports_martial_arts),
              label: 'Аттестации',
            ),
            NavigationDestination(
              // Непрочитанные чаты: раздел внутри «Ещё», и без значка новое
              // сообщение родителя тренер бы не заметил.
              icon: Badge(
                isLabelVisible: widget.chats.unreadTotal > 0,
                label: Text('${widget.chats.unreadTotal}'),
                child: const Icon(Icons.more_horiz),
              ),
              label: 'Ещё',
            ),
          ],
        ),
      ),
    );
  }
}

/// Логотип в шапке: «OCTAGON» с оранжевой полосой, как на макете.
class _Logo extends StatelessWidget {
  const _Logo();

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(
          'OCTAGON',
          style: AppTheme.light().textTheme.titleLarge?.copyWith(
            color: Colors.white,
            fontWeight: FontWeight.w800,
            letterSpacing: 1.5,
          ),
        ),
        const SizedBox(width: AppSpacing.sm),
        Container(
          width: 22,
          height: 3,
          decoration: BoxDecoration(
            color: AppColors.accent,
            borderRadius: BorderRadius.circular(2),
          ),
        ),
      ],
    );
  }
}
