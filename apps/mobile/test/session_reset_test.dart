import 'package:flutter_test/flutter_test.dart';
import 'package:octagon_mobile/app.dart';
import 'package:octagon_mobile/core/api_client.dart';
import 'package:octagon_mobile/features/attendance/attendance_repository.dart';
import 'package:octagon_mobile/features/auth/auth_controller.dart';
import 'package:octagon_mobile/features/auth/auth_models.dart';
import 'package:octagon_mobile/features/auth/auth_repository.dart';
import 'package:octagon_mobile/features/chat/chat_controller.dart';
import 'package:octagon_mobile/features/chat/chat_repository.dart';
import 'package:octagon_mobile/features/home/onboarding_repository.dart';
import 'package:octagon_mobile/features/trainer/attendance_controller.dart';
import 'package:octagon_mobile/features/trainer/trainer_repository.dart';
import 'package:octagon_mobile/session_controllers.dart';

import 'support/in_memory_token_storage.dart';
import 'support/no_file_transfer.dart';

/// Сервер без данных: любой запрос получает пустой список.
class _EmptyClient with NoFileTransfer implements ApiClient {
  Future<Map<String, dynamic>> _empty() async => {'data': <Object>[]};

  @override
  Future<Map<String, dynamic>> getJson(String path, {String? token, Map<String, String>? query}) =>
      _empty();

  @override
  Future<Map<String, dynamic>> postJson(String path, {Map<String, dynamic>? body, String? token}) =>
      _empty();

  @override
  Future<Map<String, dynamic>> putJson(String path, {Map<String, dynamic>? body, String? token}) =>
      _empty();

  @override
  Future<Map<String, dynamic>> patchJson(
    String path, {
    Map<String, dynamic>? body,
    String? token,
  }) => _empty();
}

AuthSession _session(String userId, {String access = 'a'}) => AuthSession(
  accessToken: access,
  refreshToken: 'r',
  accessExpiresAt: DateTime.now().add(const Duration(minutes: 15)),
  user: UserProfile(
    id: userId,
    email: '$userId@octagon.local',
    firstName: 'Тест',
    lastName: userId,
    role: 'STAFF',
    permissions: const [],
  ),
);

void main() {
  testWidgets('смена пользователя создаёт новые контроллеры экранов (#194)', (tester) async {
    final client = _EmptyClient();
    final auth = AuthController(
      repository: AuthRepository(client: client, storage: InMemoryTokenStorage()),
    );
    final trainer = TrainerRepository(client: client);
    final chat = ChatRepository(client: client);
    final attendance = AttendanceRepository(client: client);
    final created = <SessionControllers>[];

    auth.setSessionForTest(_session('user-a'));

    await tester.pumpWidget(
      OctagonApp(
        authController: auth,
        sessionControllers: () {
          final controllers = SessionControllers.create(
            client: client,
            mediaBase: 'http://localhost',
            attendance: attendance,
            trainer: trainer,
            chat: chat,
          );
          created.add(controllers);
          return controllers;
        },
        attendanceRepository: attendance,
        onboardingRepository: OnboardingRepository(client: client),
        apiClient: client,
        attendanceFactory: () => AttendanceController(repository: trainer),
        chatFactory: () => ChatController(repository: chat),
      ),
    );
    await tester.pumpAndSettle();
    expect(created, hasLength(1));

    // Продление сессии того же человека не сбрасывает экраны.
    auth.setSessionForTest(_session('user-a', access: 'a2'));
    auth.notifyListeners();
    await tester.pumpAndSettle();
    expect(created, hasLength(1));

    // Выход и вход другим аккаунтом: новый набор, прежний не переиспользуется.
    await auth.logout();
    await tester.pumpAndSettle();
    auth.setSessionForTest(_session('user-b'));
    auth.notifyListeners();
    await tester.pumpAndSettle();

    expect(created, hasLength(2));
    expect(identical(created[0], created[1]), isFalse);
  });
}
