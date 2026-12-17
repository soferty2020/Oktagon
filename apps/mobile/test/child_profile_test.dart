import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:octagon_mobile/app_theme.dart';
import 'package:octagon_mobile/core/api_exception.dart';
import 'package:octagon_mobile/features/athletes/athlete_models.dart';
import 'package:octagon_mobile/features/auth/auth_controller.dart';
import 'package:octagon_mobile/features/auth/auth_models.dart';
import 'package:octagon_mobile/features/auth/auth_repository.dart';
import 'package:octagon_mobile/features/child_profile/child_profile_models.dart';
import 'package:octagon_mobile/features/child_profile/child_profile_repository.dart';
import 'package:octagon_mobile/features/child_profile/child_profile_screen.dart';
import 'package:octagon_mobile/features/child_profile/photo_picker.dart';
import 'package:octagon_mobile/features/home/member_home_screen.dart';
import 'package:octagon_mobile/features/sports/sports_repository.dart';
import 'package:octagon_mobile/widgets/athlete_avatar.dart';

import 'golden_screens_test.dart' show buildAuth, buildClient, buildHome, now, wrap;
import 'support/fake_api_client.dart';
import 'support/in_memory_token_storage.dart';

const _id = 'athlete-1';
final _jpeg = Uint8List.fromList([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

Map<String, dynamic> _profile({String? photoUrl, Map<String, dynamic>? freeze}) => {
  'id': _id,
  'firstName': 'Али',
  'lastName': 'Серик',
  'middleName': null,
  'birthDate': '2016-05-10',
  'status': 'ACTIVE',
  'beltGrade': 'BLUE',
  'rank': 'kyu-8',
  'rankLabel': '8 кю',
  'beltAwardedAt': '2026-06-01',
  'photoUrl': photoUrl,
  'group': {'id': 'group-1', 'name': 'Дети 7–9'},
  'hall': {'id': 'hall-1', 'name': 'Центральный'},
  'trainers': [
    {'id': 't-1', 'userId': 'trainer-user', 'displayName': 'Иван Петров', 'isPrimary': true},
    {'id': 't-2', 'userId': null, 'displayName': 'Без входа', 'isPrimary': false},
  ],
  'startedOn': '2025-09-01',
  'activeFreeze': freeze,
};

AuthController _auth(FakeApiClient client) {
  final auth = AuthController(
    repository: AuthRepository(client: client, storage: InMemoryTokenStorage()),
  );
  auth.setSessionForTest(
    AuthSession(
      accessToken: 'token',
      refreshToken: 'refresh',
      accessExpiresAt: DateTime.now().add(const Duration(minutes: 15)),
      user: const UserProfile(
        id: 'parent-1',
        email: 'parent@octagon.local',
        firstName: 'Алия',
        lastName: 'Серик',
        role: 'MEMBER',
        permissions: [],
      ),
    ),
  );
  return auth;
}

void main() {
  group('модели (ADR-0027)', () {
    test('профиль разбирается без сдвига дат и считает возраст', () {
      final profile = ChildProfile.fromJson(_profile());

      expect(profile.birthDate, DateTime(2016, 5, 10));
      expect(profile.ageOn(DateTime(2026, 5, 9)), 9);
      expect(profile.ageOn(DateTime(2026, 5, 10)), 10);
      expect(profile.groupName, 'Дети 7–9');
      expect(profile.trainers.first.userId, 'trainer-user');
      expect(profile.isFrozen, isFalse);
      expect(profile.initials, 'АС');
    });

    test('в списке детей есть адрес фото', () {
      final athlete = LinkedAthlete.fromJson({
        'id': _id,
        'firstName': 'Али',
        'lastName': 'Серик',
        'photoUrl': '/athletes/$_id/photo?v=1',
      });

      expect(athlete.photoUrl, '/athletes/$_id/photo?v=1');
      expect(athlete.initials, 'АС');
    });

    test('тип фото — по сигнатуре', () {
      expect(detectPhotoType(_jpeg), 'image/jpeg');
      expect(detectPhotoType(Uint8List.fromList('GIF89a'.codeUnits)), isNull);
    });
  });

  group('репозиторий', () {
    test('фото грузится один раз и берётся из кеша', () async {
      final client = FakeApiClient()..bytes['/athletes/$_id/photo?v=1'] = _jpeg;
      final repository = ChildProfileRepository(client: client);

      await repository.photo('token', '/athletes/$_id/photo?v=1');
      await repository.photo('token', '/athletes/$_id/photo?v=1');

      expect(client.calls.where((call) => call.startsWith('GET /athletes')), hasLength(1));
    });

    test('неудачная загрузка не остаётся в кеше', () async {
      final client = FakeApiClient();
      final repository = ChildProfileRepository(client: client);
      const url = '/athletes/$_id/photo?v=2';

      await expectLater(repository.photo('token', url), throwsA(isA<ApiException>()));
      client.bytes[url] = _jpeg;

      expect(await repository.photo('token', url), _jpeg);
    });
  });

  group('экран профиля', () {
    late FakeApiClient client;

    Future<void> pump(
      WidgetTester tester, {
      PhotoPicker? picker,
      Future<void> Function(String)? onWriteTrainer,
      VoidCallback? onPhotoChanged,
    }) async {
      tester.view.physicalSize = const Size(1080, 5400);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);

      await tester.pumpWidget(
        MaterialApp(
          theme: AppTheme.light(),
          home: ChildProfileScreen(
            auth: _auth(client),
            repository: ChildProfileRepository(client: client),
            athleteId: _id,
            sports: ApiSportsRepository(client: client),
            pickPhoto: picker ?? (_) async => null,
            onWriteTrainer: onWriteTrainer,
            onPhotoChanged: onPhotoChanged,
            now: () => DateTime(2026, 12, 16),
          ),
        ),
      );
      await tester.pumpAndSettle();
    }

    setUp(() {
      client = FakeApiClient()
        ..responses['GET /me/athletes/$_id'] = _profile()
        ..responses['GET /me/sports'] = {
          'attestations': [
            {
              'id': 'cert-1',
              'title': 'Летняя аттестация',
              'scheduledAt': '2026-06-01T05:00:00Z',
              'athleteId': _id,
              'athleteName': 'Серик Али',
              'resultsPublished': true,
              'result': 'PASSED',
              'resultLabel': 'Сдал: 8 кю',
            },
            {
              'id': 'cert-2',
              'title': 'Чужая аттестация',
              'scheduledAt': '2026-06-01T05:00:00Z',
              'athleteId': 'other',
              'athleteName': 'Другой',
            },
          ],
          'competitions': <Object>[],
        };
    });

    testWidgets('показывает имя, возраст, группу, тренеров и ступень', (tester) async {
      await pump(tester);

      expect(find.text('Серик Али'), findsOneWidget);
      expect(find.textContaining('10 лет'), findsOneWidget);
      expect(find.text('Занимается'), findsOneWidget);
      expect(find.text('Дети 7–9'), findsOneWidget);
      expect(find.text('Центральный'), findsOneWidget);
      expect(find.text('сентябрь 2025'), findsOneWidget);
      expect(find.text('Иван Петров'), findsOneWidget);
      expect(find.text('8 кю'), findsOneWidget);
      expect(find.text('Летняя аттестация'), findsOneWidget);
      expect(find.text('Чужая аттестация'), findsNothing);
      // Без фото — инициалы.
      expect(find.text('АС'), findsOneWidget);
    });

    testWidgets('«Написать» есть только у тренера с аккаунтом', (tester) async {
      final written = <String>[];
      await pump(tester, onWriteTrainer: (id) async => written.add(id));

      expect(find.text('Написать'), findsOneWidget);
      await tester.tap(find.text('Написать'));
      expect(written, ['trainer-user']);
    });

    testWidgets('заморозка видна в статусе', (tester) async {
      client.responses['GET /me/athletes/$_id'] = _profile(
        freeze: {'startedOn': '2026-12-01', 'endedOn': null},
      );
      await pump(tester);

      expect(find.text('Заморожен с 1 декабря 2026'), findsOneWidget);
    });

    testWidgets('родитель ставит фото из галереи', (tester) async {
      client.responses['POST /me/athletes/$_id/photo'] = {'photoUrl': '/athletes/$_id/photo?v=new'};
      client.bytes['/athletes/$_id/photo?v=new'] = _jpeg;
      var changed = 0;
      PhotoSource? asked;

      await pump(
        tester,
        picker: (source) async {
          asked = source;
          return PickedPhoto(bytes: _jpeg, filename: 'photo.jpg', contentType: 'image/jpeg');
        },
        onPhotoChanged: () => changed++,
      );

      await tester.tap(find.bySemanticsLabel(RegExp('Поставить фото')));
      await tester.pumpAndSettle();
      expect(find.text('Удалить фото'), findsNothing);
      await tester.tap(find.text('Выбрать из галереи'));
      await tester.pumpAndSettle();

      expect(asked, PhotoSource.gallery);
      expect(client.uploads.single.contentType, 'image/jpeg');
      expect(client.uploads.single.path, '/me/athletes/$_id/photo');
      expect(changed, 1);
      expect(find.text('Фото сохранено'), findsOneWidget);
      expect(find.byType(Image), findsOneWidget);
    });

    testWidgets('родитель удаляет фото', (tester) async {
      client.responses['GET /me/athletes/$_id'] = _profile(photoUrl: '/athletes/$_id/photo?v=1');
      client.responses['DELETE /me/athletes/$_id/photo'] = {};
      client.bytes['/athletes/$_id/photo?v=1'] = _jpeg;

      await pump(tester);
      expect(find.byType(Image), findsOneWidget);

      await tester.tap(find.bySemanticsLabel(RegExp('Изменить фото')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Удалить фото'));
      await tester.pumpAndSettle();

      expect(client.calls, contains('DELETE /me/athletes/$_id/photo'));
      expect(find.byType(Image), findsNothing);
      expect(find.text('АС'), findsOneWidget);
    });

    testWidgets('ошибка загрузки фото показывается текстом', (tester) async {
      client.errors['POST /me/athletes/$_id/photo'] = const ApiException(
        code: 'VALIDATION_FAILED',
        message: 'Поддерживаются только JPEG, PNG и WebP',
        statusCode: 400,
      );

      await pump(
        tester,
        picker: (_) async =>
            PickedPhoto(bytes: _jpeg, filename: 'photo.jpg', contentType: 'image/jpeg'),
      );

      await tester.tap(find.bySemanticsLabel(RegExp('Поставить фото')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Сфотографировать'));
      await tester.pumpAndSettle();

      expect(find.text('Поддерживаются только JPEG, PNG и WebP'), findsOneWidget);
    });

    testWidgets('чужой ребёнок — понятная ошибка и повтор', (tester) async {
      client.errors['GET /me/athletes/$_id'] = const ApiException(
        code: 'ATHLETE_NOT_FOUND',
        message: 'Спортсмен не найден',
        statusCode: 404,
      );

      await pump(tester);

      expect(find.text('Спортсмен не найден'), findsOneWidget);
      expect(find.text('Повторить'), findsOneWidget);
    });
  });

  testWidgets('аватар без загрузчика показывает инициалы', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.light(),
        home: const AthleteAvatar(initials: 'АС', photoUrl: '/athletes/x/photo?v=1'),
      ),
    );

    expect(find.text('АС'), findsOneWidget);
  });

  testWidgets('главная: карточка ребёнка открывает профиль', (tester) async {
    // Шире телефона: тестовый шрифт Ahem шире настоящего, и строки главной,
    // рассчитанные на 360 px, не помещались бы. Вёрстку проверяют скриншоты.
    await tester.binding.setSurfaceSize(const Size(600, 1000));
    addTearDown(() => tester.binding.setSurfaceSize(null));

    final client = buildClient();
    final auth = await buildAuth(client);
    final home = buildHome(client);
    await home.load('token');
    var opened = 0;

    await tester.pumpWidget(
      wrap(
        MemberHomeContent(
          auth: auth,
          controller: home,
          now: () => now,
          onOpenProfile: () => opened++,
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byIcon(Icons.chevron_right).first);
    expect(opened, 1);
  });
}
