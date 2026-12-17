import 'core/api_client.dart';
import 'features/admin/trial_requests_screen.dart';
import 'features/athletes/athlete_repository.dart';
import 'features/attendance/attendance_repository.dart';
import 'features/attestations/attestation_controller.dart';
import 'features/attestations/attestation_repository.dart';
import 'features/chat/chat_repository.dart';
import 'features/chat/chats_controller.dart';
import 'features/child_profile/child_profile_repository.dart';
import 'features/groups/group_repository.dart';
import 'features/home/member_home_controller.dart';
import 'features/news/news_controller.dart';
import 'features/news/news_repository.dart';
import 'features/payments/payment_status_repository.dart';
import 'features/schedule/schedule_controller.dart';
import 'features/schedule/schedule_repository.dart';
import 'features/sports/sports_controller.dart';
import 'features/sports/sports_repository.dart';
import 'features/trainer/trainer_calendar_controller.dart';
import 'features/trainer/trainer_day_controller.dart';
import 'features/trainer/trainer_repository.dart';
import 'features/trainer/trainer_students_controller.dart';

/// Контроллеры экранов одной сессии (#194).
///
/// Контроллеры держат загруженные данные пользователя: детей, чаты, новости,
/// журналы. Набор создаётся при входе и отбрасывается при выходе, чтобы
/// следующий человек на том же телефоне не увидел чужие данные. Репозитории
/// состояния не держат и создаются один раз.
class SessionControllers {
  SessionControllers({
    required this.memberHome,
    required this.schedule,
    required this.news,
    required this.sports,
    required this.chats,
    required this.trainerDay,
    required this.trainerCalendar,
    required this.trainerStudents,
    required this.attestations,
    required this.trialRequests,
    this.childProfile,
  });

  /// Набор поверх общих репозиториев.
  factory SessionControllers.create({
    required ApiClient client,
    required String mediaBase,
    required AttendanceRepository attendance,
    required TrainerRepository trainer,
    required ChatRepository chat,
  }) {
    return SessionControllers(
      memberHome: MemberHomeController(
        athletes: AthleteRepository(client: client),
        groups: GroupRepository(client: client),
        schedule: ScheduleRepository(client: client),
        attendance: attendance,
        news: NewsRepository(client: client, mediaBase: mediaBase),
        payments: PaymentStatusRepository(client: client),
      ),
      schedule: ScheduleController(repository: ScheduleRepository(client: client)),
      news: NewsController(
        repository: NewsRepository(client: client, mediaBase: mediaBase),
      ),
      // Мероприятия ребёнка (#41): один запрос отдаёт аттестации и соревнования
      // своих спортсменов, уже отфильтрованные по правам и публикации.
      sports: SportsController(repository: ApiSportsRepository(client: client)),
      chats: ChatsController(repository: chat),
      // Тренерские контроллеры: репозиторий общий, состояние — раздельное.
      trainerDay: TrainerDayController(repository: trainer),
      trainerCalendar: TrainerCalendarController(repository: trainer),
      trainerStudents: TrainerStudentsController(repository: trainer),
      // Аттестации и заявки: нужны тренеру в зале и руководителю на телефоне.
      attestations: AttestationController(repository: ApiAttestationRepository(client: client)),
      trialRequests: TrialRequestsController(repository: TrialRequestsRepository(client: client)),
      // Профиль и фото ребёнка (ADR-0027): кеш фото живёт в пределах сессии.
      childProfile: ChildProfileRepository(client: client),
    );
  }

  final MemberHomeController memberHome;
  final ScheduleController schedule;
  final NewsController news;

  /// Мероприятия ребёнка: аттестации и соревнования (#41).
  final SportsController sports;
  final ChatsController chats;
  final TrainerDayController trainerDay;
  final TrainerCalendarController trainerCalendar;
  final TrainerStudentsController trainerStudents;

  /// Аттестации: нужны и тренеру (в зале), и руководителю.
  final AttestationController attestations;

  /// Заявки на пробную: работа администратора.
  final TrialRequestsController trialRequests;

  /// Профиль ребёнка и фото (ADR-0027).
  final ChildProfileRepository? childProfile;
}
