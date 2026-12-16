import 'dart:typed_data';

import 'package:flutter/material.dart';

import '../design/tokens.dart';

/// Загрузчик фото по адресу из API (ADR-0027): фото отдаётся только с токеном.
typedef PhotoLoader = Future<Uint8List> Function(String url);

/// Круглый аватар спортсмена: фото, а пока его нет или оно не загрузилось —
/// инициалы. Ошибка загрузки не показывается: аватар — украшение, и пустой
/// круг с ошибкой был бы хуже инициалов.
class AthleteAvatar extends StatelessWidget {
  const AthleteAvatar({
    super.key,
    required this.initials,
    required this.photoUrl,
    this.loadPhoto,
    this.size = 40,
  });

  final String initials;
  final String? photoUrl;
  final PhotoLoader? loadPhoto;
  final double size;

  @override
  Widget build(BuildContext context) {
    final url = photoUrl;
    final loader = loadPhoto;
    final fallback = _Initials(initials: initials, size: size);

    if (url == null || loader == null) {
      return fallback;
    }

    return FutureBuilder<Uint8List>(
      // Ключ по адресу: новое фото — новый запрос, то же — из кеша репозитория.
      key: ValueKey(url),
      future: loader(url),
      builder: (context, snapshot) {
        final bytes = snapshot.data;
        if (bytes == null || bytes.isEmpty) {
          return fallback;
        }
        return ClipOval(
          child: Image.memory(
            bytes,
            width: size,
            height: size,
            fit: BoxFit.cover,
            gaplessPlayback: true,
            errorBuilder: (context, error, stackTrace) => fallback,
          ),
        );
      },
    );
  }
}

class _Initials extends StatelessWidget {
  const _Initials({required this.initials, required this.size});

  final String initials;
  final double size;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: BoxDecoration(color: AppColors.surfaceMuted, shape: BoxShape.circle),
      child: Text(
        initials,
        style: TextStyle(
          fontSize: size * 0.36,
          fontWeight: FontWeight.w700,
          color: AppColors.textSecondary,
        ),
      ),
    );
  }
}
