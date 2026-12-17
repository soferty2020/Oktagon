import '../athletes/athlete_models.dart';

/// Тренер группы ребёнка.
class ChildTrainer {
  const ChildTrainer({
    required this.id,
    required this.userId,
    required this.displayName,
    required this.isPrimary,
  });

  final String id;

  /// Аккаунт тренера; `null` — тренер работает без входа, написать ему нельзя.
  final String? userId;
  final String displayName;
  final bool isPrimary;

  factory ChildTrainer.fromJson(Map<String, dynamic> json) {
    return ChildTrainer(
      id: json['id'] as String,
      userId: json['userId'] as String?,
      displayName: (json['displayName'] as String?) ?? '',
      isPrimary: json['isPrimary'] == true,
    );
  }
}

/// Профиль ребёнка для родителя (`GET /me/athletes/:id`, ADR-0027).
///
/// Заметок клуба, контактов и сумм здесь нет: сервер их не отдаёт.
class ChildProfile {
  const ChildProfile({
    required this.id,
    required this.firstName,
    required this.lastName,
    required this.middleName,
    required this.birthDate,
    required this.status,
    required this.beltGrade,
    required this.rankLabel,
    required this.beltAwardedAt,
    required this.photoUrl,
    required this.groupName,
    required this.hallName,
    required this.trainers,
    required this.startedOn,
    required this.freezeStartedOn,
    required this.freezeEndedOn,
  });

  final String id;
  final String firstName;
  final String lastName;
  final String? middleName;
  final DateTime? birthDate;
  final String status;
  final String beltGrade;
  final String? rankLabel;
  final DateTime? beltAwardedAt;
  final String? photoUrl;
  final String? groupName;
  final String? hallName;
  final List<ChildTrainer> trainers;
  final DateTime? startedOn;

  /// Действующая заморозка; `null` — не заморожен.
  final DateTime? freezeStartedOn;
  final DateTime? freezeEndedOn;

  bool get isFrozen => freezeStartedOn != null;

  String get displayName =>
      [lastName, firstName, middleName].where((part) => part != null && part.isNotEmpty).join(' ');

  String get initials => athleteInitials(firstName, lastName);

  /// Полных лет на дату [today].
  int? ageOn(DateTime today) {
    final born = birthDate;
    if (born == null) {
      return null;
    }
    var age = today.year - born.year;
    if (today.month < born.month || (today.month == born.month && today.day < born.day)) {
      age -= 1;
    }
    return age < 0 ? null : age;
  }

  ChildProfile withPhoto(String? url) {
    return ChildProfile(
      id: id,
      firstName: firstName,
      lastName: lastName,
      middleName: middleName,
      birthDate: birthDate,
      status: status,
      beltGrade: beltGrade,
      rankLabel: rankLabel,
      beltAwardedAt: beltAwardedAt,
      photoUrl: url,
      groupName: groupName,
      hallName: hallName,
      trainers: trainers,
      startedOn: startedOn,
      freezeStartedOn: freezeStartedOn,
      freezeEndedOn: freezeEndedOn,
    );
  }

  factory ChildProfile.fromJson(Map<String, dynamic> json) {
    final group = json['group'];
    final hall = json['hall'];
    final freeze = json['activeFreeze'];
    final trainers = json['trainers'];

    return ChildProfile(
      id: json['id'] as String,
      firstName: (json['firstName'] as String?) ?? '',
      lastName: (json['lastName'] as String?) ?? '',
      middleName: json['middleName'] as String?,
      birthDate: _date(json['birthDate']),
      status: (json['status'] as String?) ?? 'ACTIVE',
      beltGrade: (json['beltGrade'] as String?) ?? 'WHITE',
      rankLabel: json['rankLabel'] as String?,
      beltAwardedAt: _date(json['beltAwardedAt']),
      photoUrl: json['photoUrl'] as String?,
      groupName: group is Map<String, dynamic> ? group['name'] as String? : null,
      hallName: hall is Map<String, dynamic> ? hall['name'] as String? : null,
      trainers: trainers is List
          ? trainers
                .whereType<Map<String, dynamic>>()
                .map(ChildTrainer.fromJson)
                .toList(growable: false)
          : const [],
      startedOn: _date(json['startedOn']),
      freezeStartedOn: freeze is Map<String, dynamic> ? _date(freeze['startedOn']) : null,
      freezeEndedOn: freeze is Map<String, dynamic> ? _date(freeze['endedOn']) : null,
    );
  }
}

/// Календарная дата `YYYY-MM-DD` без часового пояса: день рождения не должен
/// съезжать на сутки из-за UTC.
DateTime? _date(Object? value) {
  if (value is! String || value.length < 10) {
    return null;
  }
  final parts = value.substring(0, 10).split('-').map(int.tryParse).toList();
  if (parts.length != 3 || parts.any((part) => part == null)) {
    return null;
  }
  return DateTime(parts[0]!, parts[1]!, parts[2]!);
}
