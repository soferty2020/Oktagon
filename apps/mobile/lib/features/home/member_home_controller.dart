import 'package:flutter/foundation.dart';

import '../../core/api_exception.dart';
import '../../core/request_sequence.dart';
import '../athletes/athlete_models.dart';
import '../athletes/athlete_repository.dart';
import '../attendance/attendance_repository.dart';
import '../groups/group_repository.dart';
import '../news/news_repository.dart';
import '../payments/payment_status_models.dart';
import '../payments/payment_status_repository.dart';
import '../schedule/schedule_models.dart';
import '../schedule/schedule_repository.dart';

/// Данные главной участника (H2–H3).
///
/// Собирает четыре источника: спортсменов аккаунта, группу выбранного,
/// ближайшее занятие, посещаемость за месяц и последнее объявление. Один
/// контроллер вместо четырех: блоки главной зависят от одного выбора
/// (спортсмена), и раздельные контроллеры дублировали бы это состояние.
class MemberHomeController extends ChangeNotifier {
  MemberHomeController({
    required AthleteRepository athletes,
    required GroupRepository groups,
    required ScheduleRepository schedule,
    required AttendanceRepository attendance,
    required NewsRepository news,
    required PaymentStatusRepository payments,
    DateTime Function()? clock,
  }) : _athleteRepository = athletes,
       _groups = groups,
       _schedule = schedule,
       _attendance = attendance,
       _news = news,
       _payments = payments,
       _clock = clock ?? DateTime.now;

  final AthleteRepository _athleteRepository;
  final GroupRepository _groups;
  final ScheduleRepository _schedule;
  final AttendanceRepository _attendance;
  final NewsRepository _news;
  final PaymentStatusRepository _payments;

  /// Источник времени: подменяется в тестах, чтобы «ближайшее занятие» не
  /// зависело от даты запуска.
  final DateTime Function() _clock;

  /// Отсекает ответы, пришедшие после более нового запроса (#259).
  final RequestSequence _requests = RequestSequence();

  bool _loading = false;
  String? _error;
  String? _token;
  List<LinkedAthlete> _athletes = const [];
  LinkedAthlete? _selected;
  GroupSummary? _group;
  TrainingSession? _nextSession;
  AthleteAttendance? _attendanceSummary;
  NewsPost? _latestNews;
  PaymentStatus? _paymentStatus;

  bool get loading => _loading;
  String? get error => _error;
  List<LinkedAthlete> get athletes => _athletes;
  LinkedAthlete? get selected => _selected;
  GroupSummary? get group => _group;

  /// Ближайшее занятие впереди или `null`, если его нет.
  TrainingSession? get nextSession => _nextSession;
  AthleteAttendance? get attendance => _attendanceSummary;
  NewsPost? get latestNews => _latestNews;
  PaymentStatus? get paymentStatus => _paymentStatus;

  /// Загружает спортсменов и данные по основному.
  Future<void> load(String token) async {
    _token = token;
    final request = _requests.next();
    _loading = true;
    _error = null;
    notifyListeners();

    try {
      final athletes = await _athleteRepository.listLinked(token);
      if (!_requests.isLatest(request)) {
        return;
      }
      // Выбранный ребёнок сохраняется: перезагрузка (свайп, продление сессии,
      // возврат в приложение) не должна возвращать семью с несколькими детьми
      // к основному спортсмену. Если его уже нет в списке, берётся основной.
      // Выбор читается после ответа: пока шёл запрос, родитель мог
      // переключить ребёнка.
      final previousId = _selected?.id;
      final selected =
          athletes.where((athlete) => athlete.id == previousId).firstOrNull ??
          _pickPrimary(athletes);
      _athletes = athletes;
      _selected = selected;

      final data = await _loadFor(selected, token);
      if (_requests.isLatest(request)) {
        _apply(data);
      }
    } on ApiException catch (error) {
      if (_requests.isLatest(request)) {
        _error = _describe(error);
      }
    } finally {
      if (_requests.isLatest(request)) {
        _loading = false;
        notifyListeners();
      }
    }
  }

  /// Переключает спортсмена и подгружает его данные.
  ///
  /// Данные применяются, только если за время запроса не выбрали другого
  /// ребёнка и не запустили новую загрузку (#259).
  Future<void> select(LinkedAthlete athlete) async {
    final token = _token;
    if (token == null || athlete.id == _selected?.id) {
      return;
    }

    final request = _requests.next();
    _selected = athlete;
    _loading = true;
    _error = null;
    notifyListeners();

    try {
      final data = await _loadFor(athlete, token);
      if (_requests.isLatest(request)) {
        _apply(data);
      }
    } on ApiException catch (error) {
      if (_requests.isLatest(request)) {
        _error = _describe(error);
      }
    } finally {
      if (_requests.isLatest(request)) {
        _loading = false;
        notifyListeners();
      }
    }
  }

  /// Повторная загрузка после ошибки.
  Future<void> retry() async {
    final token = _token;
    if (token != null) {
      await load(token);
    }
  }

  LinkedAthlete? _pickPrimary(List<LinkedAthlete> athletes) {
    if (athletes.isEmpty) {
      return null;
    }
    // Основной спортсмен открывается первым: родитель чаще смотрит его
    // расписание, а остальных выбирает осознанно.
    for (final athlete in athletes) {
      if (athlete.isPrimary) {
        return athlete;
      }
    }
    return athletes.first;
  }

  /// Собирает данные спортсмена, не трогая состояние контроллера: результат
  /// применяет вызывающий, если запрос ещё актуален.
  Future<_AthleteData> _loadFor(LinkedAthlete? athlete, String token) async {
    if (athlete == null) {
      return const _AthleteData();
    }

    final group = await _groups.currentForAthlete(token: token, athleteId: athlete.id);

    // Статус оплаты не зависит от группы: показывается и без занятий.
    final paymentStatus = await _payments.forAthlete(
      token: token,
      athleteId: athlete.id,
      month: _clock(),
    );

    TrainingSession? nextSession;
    AthleteAttendance? attendanceSummary;
    if (group != null) {
      final now = _clock();
      final sessions = await _schedule.listForGroup(
        token: token,
        groupId: group.id,
        from: now,
        to: now.add(const Duration(days: 30)),
      );
      nextSession = _findNextSession(sessions, now);

      // Посещаемость считается за текущий календарный месяц: это период, за
      // который родитель платит и о котором спрашивает.
      // Конец периода — «сейчас», а не конец месяца (#218): будущие занятия ещё
      // нельзя отметить, и «был 0 из 10, без отметки 5» сбивало с толку.
      final monthStart = DateTime(now.year, now.month);
      attendanceSummary = await _attendance.forAthlete(
        token: token,
        groupId: group.id,
        athleteId: athlete.id,
        from: monthStart,
        to: now,
      );
    }

    final latestNews = await _news.latestPublished(token);

    return _AthleteData(
      group: group,
      nextSession: nextSession,
      attendance: attendanceSummary,
      latestNews: latestNews,
      paymentStatus: paymentStatus,
    );
  }

  void _apply(_AthleteData data) {
    _group = data.group;
    _nextSession = data.nextSession;
    _attendanceSummary = data.attendance;
    _latestNews = data.latestNews;
    _paymentStatus = data.paymentStatus;
  }

  /// Ближайшее неотменённое занятие, которое еще не началось.
  ///
  /// Отменённые пропускаются: показывать «тренировка отменена» вместо следующей
  /// было бы бесполезно. Занятия в прошлом тоже не подходят — это не «ближайшее».
  TrainingSession? _findNextSession(List<TrainingSession> sessions, DateTime now) {
    final upcoming =
        sessions.where((session) => !session.isCancelled && session.startsAt.isAfter(now)).toList()
          ..sort((left, right) => left.startsAt.compareTo(right.startsAt));

    return upcoming.isEmpty ? null : upcoming.first;
  }

  String _describe(ApiException error) {
    return switch (error.code) {
      'NETWORK' => 'Нет связи с сервером. Проверьте соединение и повторите.',
      'UNAUTHENTICATED' => 'Сессия истекла. Войдите заново.',
      'FORBIDDEN' => 'Нет доступа к этим данным.',
      _ => error.message,
    };
  }
}

/// Данные выбранного спортсмена одной загрузки: применяются целиком, чтобы на
/// экране не смешались блоки двух детей.
class _AthleteData {
  const _AthleteData({
    this.group,
    this.nextSession,
    this.attendance,
    this.latestNews,
    this.paymentStatus,
  });

  final GroupSummary? group;
  final TrainingSession? nextSession;
  final AthleteAttendance? attendance;
  final NewsPost? latestNews;
  final PaymentStatus? paymentStatus;
}
