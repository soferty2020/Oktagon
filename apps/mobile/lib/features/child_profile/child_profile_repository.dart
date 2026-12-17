import 'dart:typed_data';

import '../../core/api_client.dart';
import 'child_profile_models.dart';

/// Профиль ребёнка и его фото (ADR-0027).
///
/// Фото отдаётся только вошедшему пользователю, поэтому грузится через
/// [ApiClient] с токеном, а не `Image.network`. Загруженные фото держатся в
/// памяти по адресу: адрес меняется вместе с файлом (`?v=`), и устаревшая
/// картинка из кеша не покажется.
class ChildProfileRepository {
  ChildProfileRepository({required ApiClient client}) : _client = client;

  final ApiClient _client;
  final Map<String, Future<Uint8List>> _photos = {};

  Future<ChildProfile> fetch(String token, String athleteId) async {
    final json = await _client.getJson('/me/athletes/$athleteId', token: token);
    return ChildProfile.fromJson(json);
  }

  /// Ставит или заменяет фото; возвращает новый адрес.
  Future<String?> uploadPhoto(
    String token,
    String athleteId, {
    required Uint8List bytes,
    required String filename,
    required String contentType,
  }) async {
    final json = await _client.postFile(
      '/me/athletes/$athleteId/photo',
      bytes: bytes,
      filename: filename,
      contentType: contentType,
      token: token,
    );
    return json['photoUrl'] as String?;
  }

  Future<void> deletePhoto(String token, String athleteId) async {
    await _client.deleteJson('/me/athletes/$athleteId/photo', token: token);
  }

  /// Байты фото по адресу из API. Неудачная загрузка из кеша убирается, чтобы
  /// следующий показ попробовал снова.
  Future<Uint8List> photo(String token, String url) {
    return _photos.putIfAbsent(url, () {
      final future = _client.getBytes(url, token: token);
      future.catchError((Object _) {
        _photos.remove(url);
        return Uint8List(0);
      });
      return future;
    });
  }
}
