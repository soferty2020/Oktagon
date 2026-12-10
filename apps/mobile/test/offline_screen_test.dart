import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:octagon_mobile/app_theme.dart';
import 'package:octagon_mobile/core/api_exception.dart';
import 'package:octagon_mobile/core/token_storage.dart';
import 'package:octagon_mobile/features/auth/auth_controller.dart';
import 'package:octagon_mobile/features/auth/auth_repository.dart';
import 'package:octagon_mobile/features/auth/offline_screen.dart';

import 'auth_repository_test.dart' show sessionResponse;
import 'support/fake_api_client.dart';
import 'support/in_memory_token_storage.dart';

void main() {
  testWidgets('«Повторить» восстанавливает сессию, когда сеть появилась (#192)', (tester) async {
    final client = FakeApiClient();
    final storage = InMemoryTokenStorage();
    await storage.write(
      StoredTokens(
        accessToken: 'expired-token',
        refreshToken: 'refresh-token',
        accessExpiresAt: DateTime.now().subtract(const Duration(minutes: 5)),
      ),
    );
    client.errors['POST /auth/refresh'] = const ApiException(
      code: 'NETWORK',
      message: 'Нет связи с сервером. Проверьте соединение.',
    );
    final controller = AuthController(
      repository: AuthRepository(client: client, storage: storage),
    );
    await controller.restore();

    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.light(),
        home: OfflineScreen(controller: controller),
      ),
    );

    expect(find.text('Нет связи с сервером'), findsOneWidget);

    client.errors.remove('POST /auth/refresh');
    client.responses['POST /auth/refresh'] = sessionResponse();
    await tester.tap(find.text('Повторить'));
    await tester.pumpAndSettle();

    expect(controller.status, AuthStatus.authenticated);
  });
}
