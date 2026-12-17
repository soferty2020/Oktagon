import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:octagon_mobile/app_theme.dart';
import 'package:octagon_mobile/core/api_exception.dart';
import 'package:octagon_mobile/core/club_clock.dart';
import 'package:octagon_mobile/features/auth/auth_controller.dart';
import 'package:octagon_mobile/features/auth/auth_models.dart';
import 'package:octagon_mobile/features/auth/auth_repository.dart';
import 'package:octagon_mobile/features/owner/owner_finance_screen.dart';
import 'package:octagon_mobile/features/owner/owner_reload.dart';
import 'package:octagon_mobile/features/owner/owner_schedule_screen.dart';

import 'support/fake_api_client.dart';
import 'support/in_memory_token_storage.dart';

/// Перезагрузка экранов владельца по сигналу оболочки (#260): возврат в
/// приложение, заход во вкладку, кнопка «Обновить».
void main() {
  ClubClock.setTimeZoneForTest('Asia/Almaty');
  final now = ClubClock.todayInClub();
  final financeCall = 'GET /finance/summary?year=${now.year}&month=${now.month}';
  final week = ClubClock.weekRange(now);
  final weekCall = 'GET /training-sessions?from=${week.from}&to=${week.to}';

  AuthController buildAuth() {
    final controller = AuthController(
      repository: AuthRepository(client: FakeApiClient(), storage: InMemoryTokenStorage()),
    );
    controller.setSessionForTest(
      AuthSession(
        accessToken: 'token',
        refreshToken: 'refresh',
        accessExpiresAt: DateTime.now().add(const Duration(hours: 1)),
        user: const UserProfile(
          id: 'user-1',
          email: 'owner@octagon.local',
          firstName: 'Владелец',
          lastName: 'Клуба',
          role: 'SUPERADMIN',
          permissions: ['finance.view'],
        ),
      ),
    );
    return controller;
  }

  Widget wrap(Widget child) => MaterialApp(
    debugShowCheckedModeBanner: false,
    theme: AppTheme.light(),
    home: Scaffold(body: child),
  );

  Map<String, dynamic> summary() => {
    'expected': 100000,
    'debt': 0,
    'debtorsWithoutExpected': 0,
    'totals': {'revenue': 50000},
  };

  int callsOf(FakeApiClient client, String call) => client.calls.where((c) => c == call).length;

  testWidgets('финансы перезапрашиваются по сигналу', (tester) async {
    final client = FakeApiClient()..responses[financeCall] = summary();
    final reload = OwnerReloadSignal();
    addTearDown(reload.dispose);

    await tester.pumpWidget(
      wrap(OwnerFinanceScreen(auth: buildAuth(), client: client, reload: reload)),
    );
    await tester.pumpAndSettle();
    expect(callsOf(client, financeCall), 1);

    reload.reload();
    await tester.pumpAndSettle();
    expect(callsOf(client, financeCall), 2);
  });

  testWidgets('ошибка тихой перезагрузки не стирает показанные финансы', (tester) async {
    final client = FakeApiClient()..responses[financeCall] = summary();
    final reload = OwnerReloadSignal();
    addTearDown(reload.dispose);

    await tester.pumpWidget(
      wrap(OwnerFinanceScreen(auth: buildAuth(), client: client, reload: reload)),
    );
    await tester.pumpAndSettle();

    client.errors[financeCall] = const ApiException(code: 'NETWORK', message: 'Нет связи');
    reload.reload();
    await tester.pumpAndSettle();

    expect(find.text('Не удалось загрузить финансы'), findsNothing);
  });

  testWidgets('кнопка «Обновить» показывает ошибку, если сеть пропала', (tester) async {
    final client = FakeApiClient()..responses[financeCall] = summary();
    final reload = OwnerReloadSignal();
    addTearDown(reload.dispose);

    await tester.pumpWidget(
      wrap(OwnerFinanceScreen(auth: buildAuth(), client: client, reload: reload)),
    );
    await tester.pumpAndSettle();

    client.errors[financeCall] = const ApiException(code: 'NETWORK', message: 'Нет связи');
    reload.reload(silent: false);
    await tester.pumpAndSettle();

    expect(find.text('Не удалось загрузить финансы'), findsOneWidget);
  });

  testWidgets('расписание перезапрашивается по сигналу', (tester) async {
    final client = FakeApiClient()..responses[weekCall] = {'data': <Map<String, dynamic>>[]};
    final reload = OwnerReloadSignal();
    addTearDown(reload.dispose);

    await tester.pumpWidget(
      wrap(OwnerScheduleScreen(auth: buildAuth(), client: client, reload: reload)),
    );
    await tester.pumpAndSettle();
    expect(callsOf(client, weekCall), 1);

    reload.reload();
    await tester.pumpAndSettle();
    expect(callsOf(client, weekCall), 2);
  });
}
