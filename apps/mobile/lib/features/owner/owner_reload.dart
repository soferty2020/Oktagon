import 'package:flutter/foundation.dart';

/// Сигнал перезагрузки вкладки владельца (#260).
///
/// Экраны владельца держат данные в своём состоянии, а `OwnerShell` хранит их
/// в `IndexedStack`: без сигнала они загружались один раз при входе, и после
/// ночи «Обзор» и «Финансы» показывали вчерашние цифры. Оболочка дёргает
/// сигнал при возврате в приложение, при заходе во вкладку и по кнопке
/// «Обновить»; экран подписывается и перезагружает себя.
class OwnerReloadSignal extends ChangeNotifier {
  bool _silent = true;

  /// Тихая перезагрузка: без скелетона и без сброса данных при ошибке сети.
  bool get silent => _silent;

  void reload({bool silent = true}) {
    _silent = silent;
    notifyListeners();
  }
}
