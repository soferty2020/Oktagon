import 'dart:typed_data';

import 'package:flutter/material.dart';

import '../../core/api_exception.dart';
import '../../design/tokens.dart';
import '../../widgets/athlete_avatar.dart';
import '../athletes/belt_grades.dart';
import '../attendance/attendance_repository.dart';
import '../auth/auth_controller.dart';
import '../payments/payment_status_models.dart';
import '../sports/sports_models.dart';
import '../sports/sports_repository.dart';
import 'child_profile_models.dart';
import 'child_profile_repository.dart';
import 'photo_picker.dart';

/// Профиль ребёнка для родителя (ADR-0027).
///
/// Отвечает на вопросы семьи в одном месте: кто тренер и где занятия, какая
/// ступень и когда следующая аттестация, как ребёнок ходит, всё ли оплачено.
/// Фото ставит и меняет только родитель; видят его все в клубе.
class ChildProfileScreen extends StatefulWidget {
  const ChildProfileScreen({
    super.key,
    required this.auth,
    required this.repository,
    required this.athleteId,
    this.sports,
    this.attendance,
    this.paymentStatus,
    this.pickPhoto = pickChildPhoto,
    this.onPhotoChanged,
    this.onOpenAttendance,
    this.onWriteTrainer,
    this.now = DateTime.now,
  });

  final AuthController auth;
  final ChildProfileRepository repository;
  final String athleteId;

  /// Аттестации и соревнования (#41); без репозитория раздел не показывается.
  final SportsRepository? sports;

  /// Посещаемость и оплата уже загружены главной: второй запрос не нужен.
  final AthleteAttendance? attendance;
  final PaymentStatus? paymentStatus;

  /// Выбор фото: в тестах подменяется, иначе открывается камера или галерея.
  final PhotoPicker pickPhoto;

  /// Фото изменилось: главная перечитывает детей, чтобы аватар обновился.
  final VoidCallback? onPhotoChanged;
  final VoidCallback? onOpenAttendance;

  /// Личный чат с тренером (BR-012): id аккаунта тренера.
  final Future<void> Function(String trainerUserId)? onWriteTrainer;

  final DateTime Function() now;

  @override
  State<ChildProfileScreen> createState() => _ChildProfileScreenState();
}

class _ChildProfileScreenState extends State<ChildProfileScreen> {
  ChildProfile? _profile;
  MeSportsOverview? _sports;
  String? _error;
  bool _loading = true;
  bool _savingPhoto = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  String? get _token => widget.auth.session?.accessToken;

  Future<void> _load() async {
    final token = _token;
    if (token == null) {
      return;
    }
    setState(() {
      _loading = true;
      _error = null;
    });

    try {
      final profile = await widget.repository.fetch(token, widget.athleteId);
      if (!mounted) {
        return;
      }
      setState(() {
        _profile = profile;
        _loading = false;
      });
    } on ApiException catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _error = error.message;
        _loading = false;
      });
      return;
    }

    // Мероприятия — дополнение: их ошибка не должна прятать профиль.
    final sports = widget.sports;
    if (sports != null) {
      try {
        final overview = await sports.fetchOverview(token);
        if (mounted) {
          setState(() => _sports = overview);
        }
      } on ApiException {
        // Раздел просто не покажется.
      }
    }
  }

  Future<Uint8List> _loadPhoto(String url) {
    final token = _token;
    if (token == null) {
      return Future.error(const ApiException(code: 'UNAUTHORIZED', message: 'Нет сессии'));
    }
    return widget.repository.photo(token, url);
  }

  Future<void> _changePhoto() async {
    final profile = _profile;
    if (profile == null || _savingPhoto) {
      return;
    }

    final action = await showModalBottomSheet<_PhotoAction>(
      context: context,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: const Icon(Icons.photo_camera_outlined),
              title: const Text('Сфотографировать'),
              onTap: () => Navigator.of(context).pop(_PhotoAction.camera),
            ),
            ListTile(
              leading: const Icon(Icons.photo_library_outlined),
              title: const Text('Выбрать из галереи'),
              onTap: () => Navigator.of(context).pop(_PhotoAction.gallery),
            ),
            if (profile.photoUrl != null)
              ListTile(
                leading: Icon(Icons.delete_outline, color: AppColors.dangerText),
                title: Text('Удалить фото', style: TextStyle(color: AppColors.dangerText)),
                onTap: () => Navigator.of(context).pop(_PhotoAction.remove),
              ),
          ],
        ),
      ),
    );

    if (action == null || !mounted) {
      return;
    }

    final token = _token;
    if (token == null) {
      return;
    }

    try {
      if (action == _PhotoAction.remove) {
        setState(() => _savingPhoto = true);
        await widget.repository.deletePhoto(token, profile.id);
        _applyPhoto(null);
        return;
      }

      final picked = await widget.pickPhoto(
        action == _PhotoAction.camera ? PhotoSource.camera : PhotoSource.gallery,
      );
      if (picked == null || !mounted) {
        return;
      }

      setState(() => _savingPhoto = true);
      final url = await widget.repository.uploadPhoto(
        token,
        profile.id,
        bytes: picked.bytes,
        filename: picked.filename,
        contentType: picked.contentType,
      );
      _applyPhoto(url);
    } on ApiException catch (error) {
      _showMessage(error.message);
    } on UnsupportedPhotoException catch (error) {
      _showMessage(error.message);
    } finally {
      if (mounted) {
        setState(() => _savingPhoto = false);
      }
    }
  }

  void _applyPhoto(String? url) {
    if (!mounted) {
      return;
    }
    setState(() => _profile = _profile?.withPhoto(url));
    widget.onPhotoChanged?.call();
    _showMessage(url == null ? 'Фото удалено' : 'Фото сохранено');
  }

  void _showMessage(String text) {
    if (!mounted) {
      return;
    }
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));
  }

  @override
  Widget build(BuildContext context) {
    final profile = _profile;

    return Scaffold(
      appBar: AppBar(title: const Text('Профиль ребёнка')),
      body: SafeArea(
        child: _loading && profile == null
            ? const Center(child: CircularProgressIndicator())
            : profile == null
            ? _ErrorView(message: _error ?? 'Не удалось загрузить профиль', onRetry: _load)
            : RefreshIndicator(
                onRefresh: _load,
                child: ListView(
                  padding: const EdgeInsets.fromLTRB(
                    AppSpacing.lg,
                    AppSpacing.md,
                    AppSpacing.lg,
                    AppSpacing.xxl,
                  ),
                  children: _sections(profile),
                ),
              ),
      ),
    );
  }

  List<Widget> _sections(ChildProfile profile) {
    final today = widget.now();
    final sports = _sports;
    final attestations =
        sports?.attestations.where((item) => item.athleteId == profile.id).toList() ?? const [];
    final competitions =
        sports?.competitions.where((item) => item.athleteId == profile.id).toList() ?? const [];

    return [
      _Header(
        profile: profile,
        today: today,
        saving: _savingPhoto,
        loadPhoto: _loadPhoto,
        onChangePhoto: _changePhoto,
      ),

      const SizedBox(height: AppSpacing.xl),
      const _SectionTitle('Занятия'),
      _InfoCard(
        rows: [
          ('Группа', profile.groupName ?? 'Не в группе'),
          if (profile.hallName != null) ('Зал', profile.hallName!),
          if (profile.startedOn != null) ('Занимается с', _monthYear(profile.startedOn!)),
        ],
      ),
      if (profile.trainers.isNotEmpty) ...[
        const SizedBox(height: AppSpacing.sm),
        for (final trainer in profile.trainers)
          _TrainerTile(
            trainer: trainer,
            onWrite: trainer.userId == null || widget.onWriteTrainer == null
                ? null
                : () => widget.onWriteTrainer!(trainer.userId!),
          ),
      ],

      const SizedBox(height: AppSpacing.xl),
      const _SectionTitle('Пояс'),
      _InfoCard(
        rows: [
          ('Ступень', profile.rankLabel ?? beltLabel(profile.beltGrade) ?? '—'),
          if (beltLabel(profile.beltGrade) != null) ('Пояс', beltLabel(profile.beltGrade)!),
          if (profile.beltAwardedAt != null) ('Присвоен', _date(profile.beltAwardedAt!)),
        ],
      ),
      if (attestations.isNotEmpty) ...[
        const SizedBox(height: AppSpacing.sm),
        for (final item in attestations.take(5)) _AttestationLine(item: item),
      ],

      if (competitions.isNotEmpty) ...[
        const SizedBox(height: AppSpacing.xl),
        const _SectionTitle('Соревнования'),
        for (final item in competitions.take(5)) _CompetitionLine(item: item),
      ],

      const SizedBox(height: AppSpacing.xl),
      const _SectionTitle('Посещаемость'),
      _AttendanceTile(attendance: widget.attendance, onOpen: widget.onOpenAttendance),

      if (widget.paymentStatus != null) ...[
        const SizedBox(height: AppSpacing.xl),
        const _SectionTitle('Оплата'),
        _PaymentTile(status: widget.paymentStatus!),
      ],
    ];
  }
}

enum _PhotoAction { camera, gallery, remove }

/// Фото, имя, возраст и статус.
class _Header extends StatelessWidget {
  const _Header({
    required this.profile,
    required this.today,
    required this.saving,
    required this.loadPhoto,
    required this.onChangePhoto,
  });

  final ChildProfile profile;
  final DateTime today;
  final bool saving;
  final PhotoLoader loadPhoto;
  final VoidCallback onChangePhoto;

  @override
  Widget build(BuildContext context) {
    final age = profile.ageOn(today);

    return Column(
      children: [
        Semantics(
          button: true,
          label: profile.photoUrl == null ? 'Поставить фото' : 'Изменить фото',
          child: InkWell(
            customBorder: const CircleBorder(),
            onTap: saving ? null : onChangePhoto,
            child: Stack(
              children: [
                AthleteAvatar(
                  initials: profile.initials,
                  photoUrl: profile.photoUrl,
                  loadPhoto: loadPhoto,
                  size: 112,
                ),
                Positioned(
                  right: 0,
                  bottom: 0,
                  child: Container(
                    width: 36,
                    height: 36,
                    decoration: BoxDecoration(
                      color: AppColors.accentFill,
                      shape: BoxShape.circle,
                      border: Border.all(color: AppColors.background, width: 3),
                    ),
                    child: saving
                        ? const Padding(
                            padding: EdgeInsets.all(8),
                            child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                          )
                        : const Icon(Icons.photo_camera, size: 18, color: Colors.white),
                  ),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: AppSpacing.md),
        Text(
          profile.displayName,
          textAlign: TextAlign.center,
          style: Theme.of(context).textTheme.headlineSmall,
        ),
        const SizedBox(height: AppSpacing.xs),
        Text(
          [
            if (age != null) _years(age),
            if (profile.birthDate != null) _date(profile.birthDate!),
          ].join(' · '),
          style: TextStyle(color: AppColors.textSecondary),
        ),
        const SizedBox(height: AppSpacing.sm),
        _StatusPill(profile: profile),
      ],
    );
  }
}

class _StatusPill extends StatelessWidget {
  const _StatusPill({required this.profile});

  final ChildProfile profile;

  @override
  Widget build(BuildContext context) {
    final frozen = profile.isFrozen || profile.status == 'FROZEN';
    final String label;
    if (frozen && profile.freezeStartedOn != null) {
      final until = profile.freezeEndedOn;
      label = until == null
          ? 'Заморожен с ${_date(profile.freezeStartedOn!)}'
          : 'Заморожен по ${_date(until)}';
    } else if (frozen) {
      label = 'Заморожен';
    } else if (profile.status == 'ARCHIVED') {
      label = 'Не занимается';
    } else {
      label = 'Занимается';
    }

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: AppSpacing.md, vertical: 6),
      decoration: BoxDecoration(
        color: frozen ? AppColors.warning.withValues(alpha: 0.15) : AppColors.surfaceMuted,
        borderRadius: BorderRadius.circular(AppRadius.pill),
      ),
      child: Text(label, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
    );
  }
}

class _SectionTitle extends StatelessWidget {
  const _SectionTitle(this.text);

  final String text;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpacing.sm),
      child: Text(text, style: Theme.of(context).textTheme.titleLarge),
    );
  }
}

class _InfoCard extends StatelessWidget {
  const _InfoCard({required this.rows});

  final List<(String, String)> rows;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: AppSpacing.lg, vertical: AppSpacing.sm),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(AppRadius.card),
        border: Border.all(color: AppColors.divider),
      ),
      child: Column(
        children: [
          for (final (label, value) in rows)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: AppSpacing.sm),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  SizedBox(
                    width: 120,
                    child: Text(label, style: TextStyle(color: AppColors.textSecondary)),
                  ),
                  Expanded(
                    child: Text(value, style: const TextStyle(fontWeight: FontWeight.w500)),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

class _TrainerTile extends StatelessWidget {
  const _TrainerTile({required this.trainer, this.onWrite});

  final ChildTrainer trainer;
  final VoidCallback? onWrite;

  @override
  Widget build(BuildContext context) {
    return ListTile(
      contentPadding: EdgeInsets.zero,
      leading: const Icon(Icons.sports_martial_arts),
      title: Text(trainer.displayName),
      subtitle: Text(trainer.isPrimary ? 'Основной тренер' : 'Тренер'),
      trailing: onWrite == null
          ? null
          : TextButton.icon(
              onPressed: onWrite,
              icon: const Icon(Icons.chat_bubble_outline, size: 18),
              label: const Text('Написать'),
            ),
    );
  }
}

class _AttestationLine extends StatelessWidget {
  const _AttestationLine({required this.item});

  final MeAttestation item;

  @override
  Widget build(BuildContext context) {
    final result = item.resultsPublished
        ? (item.resultLabel ?? 'Результат опубликован')
        : 'Результат после публикации';

    return ListTile(
      contentPadding: EdgeInsets.zero,
      leading: const Icon(Icons.military_tech_outlined),
      title: Text(item.title),
      subtitle: Text('${_date(item.scheduledAt)} · $result'),
    );
  }
}

class _CompetitionLine extends StatelessWidget {
  const _CompetitionLine({required this.item});

  final MeCompetition item;

  @override
  Widget build(BuildContext context) {
    final places = item.resultsPublished
        ? item.entries
              .where((entry) => entry.place != null)
              .map((entry) => '${entry.place} место')
              .join(', ')
        : '';

    return ListTile(
      contentPadding: EdgeInsets.zero,
      leading: const Icon(Icons.emoji_events_outlined),
      title: Text(item.title),
      subtitle: Text(
        [
          _date(item.startsAt),
          if (places.isNotEmpty) places,
          if (!item.resultsPublished) 'результат после публикации',
        ].join(' · '),
      ),
    );
  }
}

class _AttendanceTile extends StatelessWidget {
  const _AttendanceTile({required this.attendance, this.onOpen});

  final AthleteAttendance? attendance;
  final VoidCallback? onOpen;

  @override
  Widget build(BuildContext context) {
    final summary = attendance;
    final percent = summary?.percent;

    return ListTile(
      contentPadding: EdgeInsets.zero,
      leading: const Icon(Icons.check_circle_outline),
      title: Text(
        summary == null
            ? 'Пока нет отмеченных занятий'
            : percent == null
            ? 'За месяц: занятия ещё не отмечены'
            : 'За месяц: $percent%, был ${summary.present} из ${summary.total}',
      ),
      trailing: onOpen == null ? null : const Icon(Icons.chevron_right),
      onTap: onOpen,
    );
  }
}

/// Только статус, без сумм (ADR-0013).
class _PaymentTile extends StatelessWidget {
  const _PaymentTile({required this.status});

  final PaymentStatus status;

  @override
  Widget build(BuildContext context) {
    final attention = status.overdue || status.status.isAttention;

    return ListTile(
      contentPadding: EdgeInsets.zero,
      leading: Icon(
        attention ? Icons.error_outline : Icons.check_circle_outline,
        color: attention ? AppColors.accent : null,
      ),
      title: Text(status.message),
    );
  }
}

class _ErrorView extends StatelessWidget {
  const _ErrorView({required this.message, required this.onRetry});

  final String message;
  final Future<void> Function() onRetry;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(AppSpacing.xl),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(Icons.cloud_off, size: 40, color: AppColors.textSecondary),
            const SizedBox(height: AppSpacing.md),
            Text(message, textAlign: TextAlign.center),
            const SizedBox(height: AppSpacing.lg),
            FilledButton.tonal(onPressed: onRetry, child: const Text('Повторить')),
          ],
        ),
      ),
    );
  }
}

const _months = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря',
];

const _monthsNominative = [
  'январь',
  'февраль',
  'март',
  'апрель',
  'май',
  'июнь',
  'июль',
  'август',
  'сентябрь',
  'октябрь',
  'ноябрь',
  'декабрь',
];

String _date(DateTime value) => '${value.day} ${_months[value.month - 1]} ${value.year}';

String _monthYear(DateTime value) => '${_monthsNominative[value.month - 1]} ${value.year}';

/// «7 лет», «1 год», «3 года».
String _years(int age) {
  final mod10 = age % 10;
  final mod100 = age % 100;
  final word = mod10 == 1 && mod100 != 11
      ? 'год'
      : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)
      ? 'года'
      : 'лет';
  return '$age $word';
}
