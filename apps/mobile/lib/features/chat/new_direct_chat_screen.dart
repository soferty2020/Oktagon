import 'package:flutter/material.dart';

import '../../core/api_exception.dart';
import '../../design/tokens.dart';
import '../auth/auth_controller.dart';
import 'chat_models.dart';
import 'chat_repository.dart';

/// Выбор тренера для личного диалога (BR-012, #195).
///
/// Родитель пишет лично только тренерам: список приходит с сервера уже по этому
/// правилу, тренеры групп ребёнка — первыми. Экран возвращает открытый диалог,
/// а саму переписку показывает список чатов.
class NewDirectChatScreen extends StatefulWidget {
  const NewDirectChatScreen({super.key, required this.auth, required this.repository});

  final AuthController auth;
  final ChatRepository repository;

  @override
  State<NewDirectChatScreen> createState() => _NewDirectChatScreenState();
}

class _NewDirectChatScreenState extends State<NewDirectChatScreen> {
  List<DirectContact>? _contacts;
  String? _error;

  /// Диалог создаётся: повторное нажатие не должно отправить запрос дважды.
  String? _opening;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final token = widget.auth.session?.accessToken;
    if (token == null) {
      return;
    }
    setState(() {
      _error = null;
      _contacts = null;
    });
    try {
      final contacts = await widget.repository.contacts(token: token);
      if (mounted) {
        setState(() => _contacts = contacts);
      }
    } on ApiException catch (error) {
      if (mounted) {
        setState(() => _error = describeChatStartError(error));
      }
    }
  }

  Future<void> _start(DirectContact contact) async {
    final token = widget.auth.session?.accessToken;
    final userId = widget.auth.user?.id;
    if (token == null || userId == null || _opening != null) {
      return;
    }
    setState(() => _opening = contact.userId);
    try {
      final conversation = await widget.repository.startDirect(
        token: token,
        userId: contact.userId,
        currentUserId: userId,
      );
      if (mounted) {
        Navigator.of(context).pop(conversation);
      }
    } on ApiException catch (error) {
      if (!mounted) {
        return;
      }
      setState(() => _opening = null);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(describeChatStartError(error))),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Написать тренеру')),
      body: SafeArea(child: _body(context)),
    );
  }

  Widget _body(BuildContext context) {
    final error = _error;
    if (error != null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(AppSpacing.xl),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(error, textAlign: TextAlign.center),
              const SizedBox(height: AppSpacing.md),
              FilledButton.tonal(onPressed: _load, child: const Text('Повторить')),
            ],
          ),
        ),
      );
    }

    final contacts = _contacts;
    if (contacts == null) {
      return const Center(child: CircularProgressIndicator());
    }
    if (contacts.isEmpty) {
      return const Center(
        child: Padding(
          padding: EdgeInsets.all(AppSpacing.xl),
          child: Text(
            'Тренеров, которым можно написать, пока нет. Общайтесь в чате группы.',
            textAlign: TextAlign.center,
          ),
        ),
      );
    }

    return ListView.separated(
      padding: const EdgeInsets.symmetric(vertical: AppSpacing.sm),
      itemCount: contacts.length,
      separatorBuilder: (_, _) => const Divider(height: 1),
      itemBuilder: (context, index) {
        final contact = contacts[index];
        return ListTile(
          leading: CircleAvatar(
            backgroundColor: AppColors.accentSoft,
            child: Text(
              contact.displayName.isNotEmpty ? contact.displayName.characters.first : '?',
              style: const TextStyle(color: AppColors.accent, fontWeight: FontWeight.w700),
            ),
          ),
          title: Text(contact.displayName),
          subtitle: contact.isMyTrainer ? const Text('Тренер вашей группы') : null,
          trailing: _opening == contact.userId
              ? const SizedBox.square(
                  dimension: 20,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              : const Icon(Icons.chevron_right),
          onTap: _opening == null ? () => _start(contact) : null,
        );
      },
    );
  }
}

/// Текст ошибки при выборе собеседника.
String describeChatStartError(ApiException error) {
  return switch (error.code) {
    'NETWORK' => 'Нет связи с сервером. Проверьте соединение и повторите.',
    'FORBIDDEN' => 'Этому человеку нельзя написать лично. Напишите в чате группы.',
    _ => error.message,
  };
}
