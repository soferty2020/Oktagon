import 'dart:typed_data';

/// Методы ApiClient, которые фейкам сессии не нужны (ADR-0027).
///
/// Фейки в тестах продления сессии проверяют JSON-запросы; файлы и удаление
/// им не нужны, и пустые реализации в каждом фейке только шумят.
mixin NoFileTransfer {
  Future<Map<String, dynamic>> deleteJson(String path, {String? token}) =>
      throw UnimplementedError('DELETE $path');

  Future<Map<String, dynamic>> postFile(
    String path, {
    required Uint8List bytes,
    required String filename,
    required String contentType,
    String field = 'file',
    String? token,
  }) => throw UnimplementedError('POST file $path');

  Future<Uint8List> getBytes(String path, {String? token}) =>
      throw UnimplementedError('GET bytes $path');
}
