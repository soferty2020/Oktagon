import 'package:flutter/material.dart';

import '../../app_theme.dart';
import '../../design/tokens.dart';
import '../auth/auth_controller.dart';
import 'chat_controller.dart';
import 'chat_models.dart';
import 'chat_screen.dart';
import 'chats_controller.dart';
import 'new_direct_chat_screen.dart';

/// Список диалогов (H8), оформление по макету.
///
/// Диалоги приходят только те, где пользователь состоит: групповые чаты своих
/// групп и личные переписки (ADR-0011). Поэтому раздел виден всем, у кого есть
/// хотя бы один диалог.
class ChatsScreen extends StatefulWidget {
  const ChatsScreen({
    super.key,
    required this.auth,
    required this.controller,
    required this.chatFactory,
    this.canStartDirect = false,
    this.now = DateTime.now,
  });

  final AuthController auth;
  final ChatsController controller;

  /// Переписка создается на каждый диалог: состояние одной не должно переходить
  /// в другую.
  final ChatController Function() chatFactory;

  /// Показывать «Написать тренеру» (#195). Включается у родителя: по BR-012 он
  /// начинает личный диалог только с тренером, и выбор идёт из списка тренеров.
  final bool canStartDirect;

  /// Источник текущего времени: в golden-тестах подменяется, иначе скриншот
  /// зависит от дня запуска.
  final DateTime Function() now;

  @override
  State<ChatsScreen> createState() => _ChatsScreenState();
}

class _ChatsScreenState extends State<ChatsScreen> {
  @override
  void initState() {
    super.initState();
    _load();
  }

  void _load() {
    _reload();
  }

  /// Полная перезагрузка списка: при входе, по «Повторить» и свайпом вниз.
  Future<void> _reload() async {
    final token = widget.auth.session?.accessToken;
    final userId = widget.auth.user?.id;
    if (token != null && userId != null) {
      await widget.controller.load(token: token, currentUserId: userId);
    }
  }

  Future<void> _open(ChatConversation conversation) async {
    final token = widget.auth.session?.accessToken;
    final userId = widget.auth.user?.id;
    if (token == null || userId == null) {
      return;
    }

    final chat = widget.chatFactory();
    await chat.load(token: token, conversationId: conversation.id, currentUserId: userId);

    if (!mounted) {
      return;
    }

    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (context) =>
            ChatScreen(auth: widget.auth, controller: chat, title: conversation.title),
      ),
    );

    // Возврат из переписки: чтение сдвинуло отметку на сервере, поэтому список
    // перезагружается без индикатора — иначе он мигал бы на каждом возврате.
    if (mounted) {
      await widget.controller.refresh();
    }
  }

  /// Выбор тренера и переход в диалог с ним.
  Future<void> _startDirect() async {
    final conversation = await Navigator.of(context).push<ChatConversation>(
      MaterialPageRoute(
        builder: (context) =>
            NewDirectChatScreen(auth: widget.auth, repository: widget.controller.repository),
      ),
    );
    if (conversation == null || !mounted) {
      return;
    }
    await _open(conversation);
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: widget.controller,
      builder: (context, _) {
        final controller = widget.controller;

        if (controller.loading && controller.conversations.isEmpty) {
          return const Center(child: CircularProgressIndicator());
        }

        final error = controller.error;
        if (error != null && controller.conversations.isEmpty) {
          return _ErrorView(message: error, onRetry: _load);
        }

        if (controller.conversations.isEmpty) {
          // Свайп вниз работает и на пустом экране: родителя могли привязать к
          // ребёнку или добавить в группу уже после входа, и без обновления
          // чат группы не появился бы до перезапуска приложения.
          return RefreshIndicator(
            onRefresh: _reload,
            child: LayoutBuilder(
              builder: (context, constraints) => SingleChildScrollView(
                physics: const AlwaysScrollableScrollPhysics(),
                child: ConstrainedBox(
                  constraints: BoxConstraints(minHeight: constraints.maxHeight),
                  child: _EmptyView(onStartDirect: widget.canStartDirect ? _startDirect : null),
                ),
              ),
            ),
          );
        }

        return RefreshIndicator(
          onRefresh: _reload,
          child: ListView.separated(
            padding: const EdgeInsets.fromLTRB(
              AppSpacing.lg,
              AppSpacing.md,
              AppSpacing.lg,
              AppSpacing.xxl,
            ),
            itemCount: controller.conversations.length + 1,
            separatorBuilder: (_, _) => const SizedBox(height: AppSpacing.sm),
            itemBuilder: (context, index) {
              if (index == 0) {
                return Padding(
                  padding: const EdgeInsets.only(bottom: AppSpacing.sm),
                  child: Row(
                    children: [
                      Expanded(
                        child: Text('Чат', style: Theme.of(context).textTheme.headlineMedium),
                      ),
                      if (widget.canStartDirect)
                        FilledButton.tonalIcon(
                          style: AppTheme.compactButton,
                          onPressed: _startDirect,
                          icon: const Icon(Icons.edit_outlined, size: 18),
                          label: const Text('Написать тренеру'),
                        ),
                    ],
                  ),
                );
              }

              final conversation = controller.conversations[index - 1];
              return _ConversationTile(
                conversation: conversation,
                onTap: () => _open(conversation),
                now: widget.now,
              );
            },
          ),
        );
      },
    );
  }
}

class _ConversationTile extends StatelessWidget {
  const _ConversationTile({
    required this.conversation,
    required this.onTap,
    this.now = DateTime.now,
  });

  final ChatConversation conversation;
  final VoidCallback onTap;

  /// Время для подписи «вчера»; в тестах подменяется.
  final DateTime Function() now;

  @override
  Widget build(BuildContext context) {
    final last = conversation.lastMessage;
    final initial = conversation.title.isEmpty
        ? '?'
        : conversation.title.characters.first.toUpperCase();

    // Для группового чата показывается, кто написал последним: иначе в чате
    // группы непонятно, отвечает тренер или другой родитель.
    final preview = last == null
        ? 'Сообщений пока нет'
        : last.isDeleted
        ? 'Сообщение удалено'
        : conversation.isGroup
        ? '${last.sender.firstName}: ${last.body}'
        : last.body;

    return Material(
      color: AppColors.background,
      borderRadius: BorderRadius.circular(AppRadius.card),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(AppRadius.card),
        child: Container(
          padding: const EdgeInsets.all(AppSpacing.md),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(AppRadius.card),
            border: Border.all(color: AppColors.divider),
          ),
          child: Row(
            children: [
              CircleAvatar(
                radius: 22,
                backgroundColor: conversation.isGroup
                    ? AppColors.surfaceMuted
                    : AppColors.accentSoft,
                child: conversation.isGroup
                    ? Icon(Icons.groups, size: 20, color: AppColors.textSecondary)
                    : Text(
                        initial,
                        style: TextStyle(color: AppColors.accent, fontWeight: FontWeight.w700),
                      ),
              ),
              const SizedBox(width: AppSpacing.md),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            conversation.title,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 15),
                          ),
                        ),
                        if (conversation.lastMessageAt != null)
                          Text(
                            _shortTime(conversation.lastMessageAt!, now: now()),
                            style: TextStyle(fontSize: 11, color: AppColors.textTertiary),
                          ),
                      ],
                    ),
                    const SizedBox(height: 2),
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            preview,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(fontSize: 13, color: AppColors.textSecondary),
                          ),
                        ),
                        if (conversation.unreadCount > 0) ...[
                          const SizedBox(width: AppSpacing.sm),
                          Container(
                            padding: const EdgeInsets.symmetric(
                              horizontal: AppSpacing.sm,
                              vertical: 2,
                            ),
                            decoration: BoxDecoration(
                              color: AppColors.accent,
                              borderRadius: BorderRadius.circular(AppRadius.pill),
                            ),
                            child: Text(
                              '${conversation.unreadCount}',
                              style: const TextStyle(
                                color: Colors.white,
                                fontSize: 11,
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                          ),
                        ],
                      ],
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _EmptyView extends StatelessWidget {
  const _EmptyView({this.onStartDirect});

  /// «Написать тренеру», если пользователь может начать личный диалог.
  final VoidCallback? onStartDirect;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(AppSpacing.xl),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(Icons.forum_outlined, size: 40, color: AppColors.textSecondary),
            const SizedBox(height: AppSpacing.md),
            Text('Диалогов пока нет', style: Theme.of(context).textTheme.titleMedium),
            const SizedBox(height: AppSpacing.sm),
            Text(
              'Здесь появятся чат группы и личные переписки с тренером.',
              textAlign: TextAlign.center,
              style: TextStyle(color: AppColors.textSecondary),
            ),
            if (onStartDirect != null) ...[
              const SizedBox(height: AppSpacing.lg),
              FilledButton.icon(
                onPressed: onStartDirect,
                icon: const Icon(Icons.edit_outlined, size: 18),
                label: const Text('Написать тренеру'),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _ErrorView extends StatelessWidget {
  const _ErrorView({required this.message, required this.onRetry});

  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(AppSpacing.xl),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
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

String _shortTime(DateTime value, {DateTime? now}) {
  final current = now ?? DateTime.now();
  final today = DateTime(current.year, current.month, current.day);
  final day = DateTime(value.year, value.month, value.day);

  if (day == today) {
    return '${value.hour.toString().padLeft(2, '0')}:'
        '${value.minute.toString().padLeft(2, '0')}';
  }
  if (today.difference(day).inDays == 1) {
    return 'вчера';
  }
  return '${value.day}.${value.month.toString().padLeft(2, '0')}';
}
