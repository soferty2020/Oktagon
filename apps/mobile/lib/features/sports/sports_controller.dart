import 'package:flutter/foundation.dart';

import '../../core/request_sequence.dart';
import 'sports_models.dart';
import 'sports_repository.dart';

/// Состояние экрана «Спорт».
///
/// Хранит выбранного ребёнка: переключение между детьми должно сохраняться, пока
/// экран открыт, иначе родителю с двумя детьми приходится выбирать заново после
/// каждого обновления (#41).
class SportsController extends ChangeNotifier {
  SportsController({required this.repository});

  final SportsRepository repository;

  MeSportsOverview? _overview;
  String? _error;

  /// Отсекает ответы, пришедшие после более нового запроса (#259).
  final RequestSequence _requests = RequestSequence();

  bool _loading = false;
  String? _selectedAthleteId;

  MeSportsOverview? get overview => _overview;
  String? get error => _error;
  bool get loading => _loading;

  /// Выбранный ребёнок; `null` — показать всех.
  String? get selectedAthleteId => _selectedAthleteId;

  /// Дети, по которым есть мероприятия.
  List<({String id, String name})> get athletes {
    final names = <String, String>{};

    for (final item in _overview?.attestations ?? const <MeAttestation>[]) {
      names[item.athleteId] = item.athleteName;
    }
    for (final item in _overview?.competitions ?? const <MeCompetition>[]) {
      names[item.athleteId] = item.athleteName;
    }

    final entries = names.entries.toList()..sort((a, b) => a.value.compareTo(b.value));
    return entries.map((entry) => (id: entry.key, name: entry.value)).toList(growable: false);
  }

  List<MeAttestation> get attestations {
    final items = _overview?.attestations ?? const <MeAttestation>[];
    if (_selectedAthleteId == null) {
      return items;
    }
    return items.where((item) => item.athleteId == _selectedAthleteId).toList(growable: false);
  }

  List<MeCompetition> get competitions {
    final items = _overview?.competitions ?? const <MeCompetition>[];
    if (_selectedAthleteId == null) {
      return items;
    }
    return items.where((item) => item.athleteId == _selectedAthleteId).toList(growable: false);
  }

  /// [silent] — обновление без индикатора загрузки и без сброса показанных
  /// данных при ошибке (возврат в приложение, заход во вкладку).
  Future<void> load(String token, {bool silent = false}) async {
    final request = _requests.next();
    if (!silent) {
      _loading = true;
      _error = null;
      notifyListeners();
    }

    try {
      final overview = await repository.fetchOverview(token);
      if (_requests.isLatest(request)) {
        _overview = overview;
        _error = null;
      }
    } catch (error) {
      if (!silent && _requests.isLatest(request)) {
        _error = 'Не удалось загрузить мероприятия';
        _overview = null;
      }
      if (kDebugMode) {
        debugPrint('SportsController.load: $error');
      }
    } finally {
      // Последний запрос снимает индикатор, даже если он тихий: он мог
      // вытеснить обычную загрузку, и та индикатор уже не снимет.
      if (_requests.isLatest(request)) {
        _loading = false;
        notifyListeners();
      }
    }
  }

  /// Переключение ребёнка. `null` — все дети.
  void selectAthlete(String? athleteId) {
    _selectedAthleteId = athleteId;
    notifyListeners();
  }
}
