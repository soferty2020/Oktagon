import 'dart:typed_data';

import 'package:image_picker/image_picker.dart';

/// Откуда взять фото ребёнка.
enum PhotoSource { camera, gallery }

/// Выбранное фото, готовое к загрузке.
class PickedPhoto {
  const PickedPhoto({required this.bytes, required this.filename, required this.contentType});

  final Uint8List bytes;
  final String filename;
  final String contentType;
}

/// Файл не JPEG, PNG или WebP: сервер такой не примет (ADR-0027).
class UnsupportedPhotoException implements Exception {
  const UnsupportedPhotoException();

  String get message => 'Поддерживаются только JPEG, PNG и WebP';
}

/// Выбор фото; `null` — человек передумал.
typedef PhotoPicker = Future<PickedPhoto?> Function(PhotoSource source);

/// Камера или галерея через официальный плагин.
///
/// Фото уменьшается на телефоне до 1600 px и сжимается: сервер принимает до
/// 5 МБ, а снимок современной камеры весит больше. Для аватара этого с запасом.
Future<PickedPhoto?> pickChildPhoto(PhotoSource source) async {
  final file = await ImagePicker().pickImage(
    source: source == PhotoSource.camera ? ImageSource.camera : ImageSource.gallery,
    maxWidth: 1600,
    maxHeight: 1600,
    imageQuality: 85,
    preferredCameraDevice: CameraDevice.rear,
  );
  if (file == null) {
    return null;
  }

  final bytes = await file.readAsBytes();
  final type = detectPhotoType(bytes);
  if (type == null) {
    // HEIC и прочее: плагин обычно перекодирует в JPEG, но не на всех прошивках.
    throw const UnsupportedPhotoException();
  }

  final extension = switch (type) {
    'image/png' => 'png',
    'image/webp' => 'webp',
    _ => 'jpg',
  };
  return PickedPhoto(bytes: bytes, filename: 'photo.$extension', contentType: type);
}

/// Тип по сигнатуре: так же проверяет сервер, расширению файла верить нельзя.
String? detectPhotoType(Uint8List bytes) {
  if (bytes.length >= 3 && bytes[0] == 0xff && bytes[1] == 0xd8 && bytes[2] == 0xff) {
    return 'image/jpeg';
  }
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length >= 8 && List.generate(8, (i) => bytes[i] == png[i]).every((ok) => ok)) {
    return 'image/png';
  }
  if (bytes.length >= 12 &&
      String.fromCharCodes(bytes.sublist(0, 4)) == 'RIFF' &&
      String.fromCharCodes(bytes.sublist(8, 12)) == 'WEBP') {
    return 'image/webp';
  }
  return null;
}
