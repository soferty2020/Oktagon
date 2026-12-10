import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:octagon_mobile/app_theme.dart';
import 'package:octagon_mobile/core/api_exception.dart';
import 'package:octagon_mobile/features/auth/auth_controller.dart';
import 'package:octagon_mobile/features/auth/auth_models.dart';
import 'package:octagon_mobile/features/auth/auth_repository.dart';
import 'package:octagon_mobile/features/chat/chat_controller.dart';
import 'package:octagon_mobile/features/chat/chat_repository.dart';
import 'package:octagon_mobile/features/chat/chat_screen.dart';
import 'package:octagon_mobile/features/chat/chats_controller.dart';
import 'package:octagon_mobile/features/chat/chats_screen.dart';
import 'package:octagon_mobile/features/chat/new_direct_chat_screen.dart';
import 'package:octagon_mobile/features/trainer/trainer_more_screen.dart';

import 'chat_test.dart' show conversation, currentUserId;
import 'support/fake_api_client.dart';
import 'support/in_memory_token_storage.dart';

AuthController _auth(FakeApiClient client, {String role = 'MEMBER'}) {
  final auth = AuthController(
    repository: AuthRepository(client: client, storage: InMemoryTokenStorage()),
  );
  auth.setSessionForTest(
    AuthSession(
      accessToken: 'token',
      refreshToken: 'refresh',
      accessExpiresAt: DateTime.now().add(const Duration(minutes: 15)),
      user: UserProfile(
        id: currentUserId,
        email: 'parent@octagon.local',
        firstName: 'Алия',
        lastName: 'Серик',
        role: role,
        permissions: const [],
      ),
    ),
  );
  return auth;
}

const _contacts = {
  'data': [
    {'userId': 'trainer-1', 'displayName': 'Иван Тренеров', 'isMyTrainer': true},
    {'userId': 'trainer-2', 'displayName': 'Олег Сенсеев', 'isMyTrainer': false},
  ],
};

void main() {
  group('репозиторий (#195)', () {
    test('список собеседников разбирается из ответа', () async {
      final client = FakeApiClient();
      client.responses['GET /conversations/contacts'] = _contacts;

      final contacts = await ChatRepository(client: client).contacts(token: 'token');

      expect(contacts.map((c) => c.displayName), ['Иван Тренеров', 'Олег Сенсеев']);
      expect(contacts.first.isMyTrainer, isTrue);
    });

    test('личный диалог создаётся с одним собеседником', () async {
      final client = FakeApiClient();
      client.responses['POST /conversations'] = conversation(
        id: 'dm-1',
        type: 'DIRECT',
        title: 'Иван Тренеров',
      );

      final created = await ChatRepository(client: client)
          .startDirect(token: 'token', userId: 'trainer-1', currentUserId: currentUserId);

      expect(created.id, 'dm-1');
      expect(client.postBodies.single, {
        'participantIds': ['trainer-1'],
      });
    });
  });

  testWidgets('родитель пишет тренеру из списка чатов (#195)', (tester) async {
    final client = FakeApiClient();
    client.responses['GET /conversations'] = {'data': <Object>[]};
    client.responses['GET /conversations/contacts'] = _contacts;
    client.responses['POST /conversations'] = conversation(
      id: 'dm-1',
      type: 'DIRECT',
      title: 'Иван Тренеров',
    );
    client.responses['GET /conversations/dm-1'] = {
      ...conversation(id: 'dm-1', type: 'DIRECT', title: 'Иван Тренеров'),
      'messages': <Object>[],
    };
    final repository = ChatRepository(client: client);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.light(),
        home: Scaffold(
          body: ChatsScreen(
            auth: _auth(client),
            controller: ChatsController(repository: repository),
            chatFactory: () => ChatController(repository: repository),
            canStartDirect: true,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.text('Написать тренеру'));
    await tester.pumpAndSettle();

    expect(find.byType(NewDirectChatScreen), findsOneWidget);
    expect(find.text('Тренер вашей группы'), findsOneWidget);

    await tester.tap(find.text('Иван Тренеров'));
    await tester.pumpAndSettle();

    expect(find.byType(ChatScreen), findsOneWidget);
    expect(client.calls, contains('POST /conversations'));
  });

  testWidgets('заголовок и кнопка «Написать тренеру» помещаются на узком экране (#213)', (
    tester,
  ) async {
    // 360 px — самый узкий распространённый Android. Раньше кнопка с темой
    // `Size.fromHeight` забирала всю строку: заголовок «Чат» сжимался до нуля и
    // рисовался по букве в столбик, а сама кнопка уезжала за край экрана.
    await tester.binding.setSurfaceSize(const Size(360, 740));
    addTearDown(() => tester.binding.setSurfaceSize(null));

    final client = FakeApiClient();
    client.responses['GET /conversations'] = {
      'data': [conversation(id: 'group-1', type: 'GROUP', title: 'Дети 5–7 лет')],
    };
    final repository = ChatRepository(client: client);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.light(),
        home: Scaffold(
          body: ChatsScreen(
            auth: _auth(client),
            controller: ChatsController(repository: repository),
            chatFactory: () => ChatController(repository: repository),
            canStartDirect: true,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final button = tester.getRect(find.widgetWithText(FilledButton, 'Написать тренеру'));
    expect(button.left, greaterThanOrEqualTo(0));
    expect(button.right, lessThanOrEqualTo(360));

    final title = tester.getRect(find.text('Чат'));
    expect(title.right, lessThanOrEqualTo(button.left));
  });

  testWidgets('без флага кнопки «Написать тренеру» нет', (tester) async {
    final client = FakeApiClient();
    client.responses['GET /conversations'] = {'data': <Object>[]};
    final repository = ChatRepository(client: client);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ChatsScreen(
            auth: _auth(client, role: 'STAFF'),
            controller: ChatsController(repository: repository),
            chatFactory: () => ChatController(repository: repository),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Написать тренеру'), findsNothing);
  });

  testWidgets('отказ сервера показывается понятным текстом', (tester) async {
    final client = FakeApiClient();
    client.responses['GET /conversations/contacts'] = _contacts;
    client.errors['POST /conversations'] = const ApiException(
      code: 'FORBIDDEN',
      message: 'forbidden',
      statusCode: 403,
    );

    await tester.pumpWidget(
      MaterialApp(
        home: NewDirectChatScreen(
          auth: _auth(client),
          repository: ChatRepository(client: client),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('Олег Сенсеев'));
    await tester.pumpAndSettle();

    expect(find.textContaining('нельзя написать лично'), findsOneWidget);
    expect(find.byType(NewDirectChatScreen), findsOneWidget);
  });

  testWidgets('у тренера в «Ещё» есть чаты с непрочитанными (#195)', (tester) async {
    final client = FakeApiClient();
    client.responses['GET /conversations'] = {
      'data': [conversation(id: 'dm-1', type: 'DIRECT', title: 'Алия Серик', unread: 3)],
    };
    final chats = ChatsController(repository: ChatRepository(client: client));
    await chats.load(token: 'token', currentUserId: 'trainer-1');
    var opened = 0;

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: TrainerMoreScreen(
            auth: _auth(client, role: 'STAFF'),
            chats: chats,
            onOpenChats: () => opened++,
          ),
        ),
      ),
    );

    expect(find.text('Чаты'), findsOneWidget);
    expect(find.text('3'), findsOneWidget);

    await tester.tap(find.text('Чаты'));
    expect(opened, 1);
  });
}
