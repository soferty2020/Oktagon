import 'package:flutter/material.dart';

import '../../core/api_client.dart';
import '../../core/club_clock.dart';
import '../../design/tokens.dart';
import '../../widgets/brand_app_bar.dart';
import '../attestations/attestation_controller.dart';
import '../admin/trial_requests_screen.dart';
import '../chat/chat_controller.dart';
import '../chat/chats_controller.dart';
import '../news/news_controller.dart';
import '../auth/auth_controller.dart';
import 'owner_athletes_screen.dart';
import 'owner_finance_screen.dart';
import 'owner_more_screen.dart';
import 'owner_overview_screen.dart';
import 'owner_reload.dart';
import 'owner_schedule_screen.dart';

/// Каркас приложения владельца клуба.
///
/// Заменяет прежний `AdminShell` с четырьмя разделами. Нижняя навигация —
/// пять разделов по утверждённой концепции: Обзор, Спортсмены, Расписание,
/// Финансы, Ещё. Заявки, аттестации, отчёты, группы, тренеры, чаты и новости
/// живут внутри «Обзора» и «Ещё», чтобы основные действия были на первом экране.
///
/// Данные берутся из тех же API, что и веб-админка: отдельных «мобильных»
/// эндпоинтов нет, цифры обязаны совпадать.
class OwnerShell extends StatefulWidget {
  const OwnerShell({
    super.key,
    required this.auth,
    required this.attestations,
    required this.trialRequests,
    required this.news,
    required this.chats,
    required this.chatFactory,
    required this.client,
  });

  final AuthController auth;
  final AttestationController attestations;
  final TrialRequestsController trialRequests;
  final NewsController news;
  final ChatsController chats;
  final ChatController Function() chatFactory;
  final ApiClient client;

  @override
  State<OwnerShell> createState() => _OwnerShellState();
}

class _OwnerShellState extends State<OwnerShell> with WidgetsBindingObserver {
  int _index = 0;

  /// Сигналы перезагрузки вкладок с данными: Обзор, Спортсмены, Расписание,
  /// Финансы. «Ещё» — меню, ему обновляться нечего.
  final List<OwnerReloadSignal> _reload = List.generate(4, (_) => OwnerReloadSignal());

  /// Когда приложение ушло в фон: по нему понятно, насколько устарели данные.
  DateTime? _pausedAt;

  /// Сколько приложение может пробыть в фоне, прежде чем данные обновятся при
  /// возврате. То же значение, что у участника и тренера.
  static const Duration _staleAfter = Duration(minutes: 2);

  @override
  void initState() {
    super.initState();
    // Часовой пояс клуба: без него время занятий показывалось в поясе телефона.
    ClubClock.load(widget.client);
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    for (final signal in _reload) {
      signal.dispose();
    }
    super.dispose();
  }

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
      // Все вкладки живут в IndexedStack, поэтому обновляются все: иначе
      // переход на соседнюю показал бы вчерашние цифры.
      for (final signal in _reload) {
        signal.reload();
      }
    }
  }

  /// Переключает вкладку и тихо обновляет её данные (#260).
  void _selectTab(int index) {
    final changed = index != _index;
    setState(() => _index = index);
    if (changed && index < _reload.length) {
      _reload[index].reload();
    }
  }

  /// Показываем шапку с логотипом только на корневых экранах: на вложенных
  /// страницах («Аттестации», «Заявки») её заменяет AppBar с кнопкой «назад».
  bool _showBrandBar = true;

  /// Открывает вложенный экран.
  ///
  /// [needsChrome] — у экрана нет своего Scaffold (Профиль, Чаты, Новости):
  /// его нужно обернуть, иначе Material-тема не применяется и Android рисует
  /// чёрный фон с жёлтыми подчёркиваниями. Экраны, которые уже содержат
  /// Scaffold (Заявки, Аттестации, Отчёты), открываются как есть.
  void _openNested(Widget screen, {bool needsChrome = false, String? title}) {
    setState(() => _showBrandBar = false);
    final page = needsChrome
        ? Scaffold(
            appBar: AppBar(title: Text(title ?? '')),
            body: SafeArea(child: screen),
          )
        : screen;

    Navigator.of(context)
        .push(MaterialPageRoute<void>(builder: (_) => page))
        .whenComplete(() => setState(() => _showBrandBar = true));
  }

  @override
  Widget build(BuildContext context) {
    final screens = [
      OwnerOverviewScreen(
        auth: widget.auth,
        client: widget.client,
        onOpen: (screen, {bool needsChrome = false, String? title}) =>
            _openNested(screen, needsChrome: needsChrome, title: title),
        onOpenTrialRequests: () =>
            _openNested(TrialRequestsScreen(auth: widget.auth, controller: widget.trialRequests)),
        onOpenTab: _selectTab,
        reload: _reload[0],
      ),
      OwnerAthletesScreen(auth: widget.auth, client: widget.client, reload: _reload[1]),
      OwnerScheduleScreen(auth: widget.auth, client: widget.client, reload: _reload[2]),
      OwnerFinanceScreen(auth: widget.auth, client: widget.client, reload: _reload[3]),
      OwnerMoreScreen(
        auth: widget.auth,
        client: widget.client,
        attestations: widget.attestations,
        trialRequests: widget.trialRequests,
        news: widget.news,
        chats: widget.chats,
        chatFactory: widget.chatFactory,
        onOpen: _openNested,
      ),
    ];

    return Scaffold(
      appBar: _showBrandBar
          ? BrandAppBar(
              actions: [
                IconButton(
                  tooltip: 'Обновить',
                  icon: const Icon(Icons.refresh, color: Colors.white),
                  // Раньше кнопка только перерисовывала оболочку, а данные
                  // вкладки не перезапрашивались. Теперь загрузка видна.
                  onPressed: () {
                    if (_index < _reload.length) {
                      _reload[_index].reload(silent: false);
                    }
                  },
                ),
              ],
            )
          : null,
      body: SafeArea(
        child: IndexedStack(index: _index, children: screens),
      ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _index,
        onDestinationSelected: _selectTab,
        backgroundColor: AppColors.background,
        indicatorColor: AppColors.accentSoft,
        destinations: const [
          NavigationDestination(
            icon: Icon(Icons.donut_large_outlined),
            selectedIcon: Icon(Icons.donut_large),
            label: 'Обзор',
          ),
          NavigationDestination(
            icon: Icon(Icons.people_outline),
            selectedIcon: Icon(Icons.people),
            label: 'Спортсмены',
          ),
          NavigationDestination(
            icon: Icon(Icons.calendar_today_outlined),
            selectedIcon: Icon(Icons.calendar_today),
            label: 'Расписание',
          ),
          NavigationDestination(
            icon: Icon(Icons.account_balance_wallet_outlined),
            selectedIcon: Icon(Icons.account_balance_wallet),
            label: 'Финансы',
          ),
          NavigationDestination(
            icon: Icon(Icons.more_horiz),
            selectedIcon: Icon(Icons.more_horiz),
            label: 'Ещё',
          ),
        ],
      ),
    );
  }
}
