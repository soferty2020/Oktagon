import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:octagon_mobile/app_theme.dart';
import 'package:octagon_mobile/core/api_exception.dart';
import 'package:octagon_mobile/features/auth/auth_controller.dart';
import 'package:octagon_mobile/features/auth/auth_repository.dart';
import 'package:octagon_mobile/features/auth/forgot_password_screen.dart';
import 'package:octagon_mobile/features/auth/login_screen.dart';

import 'support/fake_api_client.dart';
import 'support/in_memory_token_storage.dart';

/// Восстановление пароля (#240): приложение запрашивает письмо, пароль
/// задаётся на странице по ссылке.
void main() {
  late FakeApiClient client;
  late AuthController controller;

  setUp(() {
    client = FakeApiClient();
    controller = AuthController(
      repository: AuthRepository(client: client, storage: InMemoryTokenStorage()),
    );
  });

  Future<void> openFromLogin(WidgetTester tester) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.light(),
        home: LoginScreen(controller: controller),
      ),
    );
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextFormField).first, 'parent@example.com');
    await tester.tap(find.text('Забыли пароль?'));
    await tester.pumpAndSettle();
  }

  testWidgets('с экрана входа открывается форма, почта подставлена', (tester) async {
    await openFromLogin(tester);

    expect(find.byType(ForgotPasswordScreen), findsOneWidget);
    expect(find.widgetWithText(TextFormField, 'parent@example.com'), findsOneWidget);
  });

  testWidgets('после отправки — нейтральный текст «если адрес зарегистрирован»', (tester) async {
    client.responses['POST /auth/password/forgot'] = {};
    await openFromLogin(tester);

    await tester.tap(find.widgetWithText(FilledButton, 'Получить ссылку'));
    await tester.pumpAndSettle();

    expect(client.calls, contains('POST /auth/password/forgot'));
    expect(client.postBodies.last, {'email': 'parent@example.com'});
    expect(find.textContaining('Если адрес parent@example.com зарегистрирован'), findsOneWidget);
  });

  testWidgets('лимит запросов — понятная ошибка, форма остаётся', (tester) async {
    client.errors['POST /auth/password/forgot'] = const ApiException(
      code: 'RATE_LIMITED',
      message: 'Слишком много попыток, попробуйте позже',
      statusCode: 429,
    );
    await openFromLogin(tester);

    await tester.tap(find.widgetWithText(FilledButton, 'Получить ссылку'));
    await tester.pumpAndSettle();

    expect(find.textContaining('Подождите минуту'), findsOneWidget);
    expect(find.widgetWithText(FilledButton, 'Получить ссылку'), findsOneWidget);
  });
}
