import 'package:flutter/material.dart';

import '../../core/api_exception.dart';
import '../../design/tokens.dart';
import 'auth_controller.dart';

/// Восстановление пароля (#240, ADR-0024).
///
/// Приложение только запрашивает письмо: новый пароль задаётся на странице по
/// ссылке из письма. Так не нужен deep link в приложение, а ссылка работает и
/// с компьютера. Ответ сервера одинаков для любого адреса, поэтому и текст
/// после отправки — «если адрес зарегистрирован».
class ForgotPasswordScreen extends StatefulWidget {
  const ForgotPasswordScreen({super.key, required this.auth, this.initialEmail = ''});

  final AuthController auth;
  final String initialEmail;

  @override
  State<ForgotPasswordScreen> createState() => _ForgotPasswordScreenState();
}

class _ForgotPasswordScreenState extends State<ForgotPasswordScreen> {
  final _formKey = GlobalKey<FormState>();
  late final TextEditingController _email = TextEditingController(text: widget.initialEmail);
  bool _busy = false;
  bool _sent = false;
  String? _error;

  @override
  void dispose() {
    _email.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!(_formKey.currentState?.validate() ?? false)) {
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await widget.auth.requestPasswordReset(_email.text);
      if (mounted) {
        setState(() => _sent = true);
      }
    } on ApiException catch (error) {
      if (mounted) {
        setState(
          () => _error = error.code == 'RATE_LIMITED'
              ? 'Слишком много попыток. Подождите минуту и попробуйте снова.'
              : describeAuthError(error),
        );
      }
    } finally {
      if (mounted) {
        setState(() => _busy = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;

    return Scaffold(
      appBar: AppBar(title: const Text('Восстановление пароля')),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: _sent ? _buildSent(textTheme) : _buildForm(textTheme),
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildSent(TextTheme textTheme) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Icon(Icons.mark_email_read_outlined, size: 48, color: AppColors.successText),
        const SizedBox(height: 16),
        Semantics(
          liveRegion: true,
          child: Text(
            'Если адрес ${_email.text.trim()} зарегистрирован, мы отправили на него письмо '
            'со ссылкой. Откройте её, задайте новый пароль и войдите в приложение. '
            'Ссылка действует 1 час; если письма нет, проверьте папку «Спам».',
            textAlign: TextAlign.center,
            style: textTheme.bodyMedium,
          ),
        ),
        const SizedBox(height: 24),
        FilledButton(
          onPressed: () => Navigator.of(context).pop(),
          child: const Text('Вернуться ко входу'),
        ),
      ],
    );
  }

  Widget _buildForm(TextTheme textTheme) {
    return Form(
      key: _formKey,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            'Укажите почту, с которой входите в OCTAGON: пришлём ссылку для нового пароля.',
            style: textTheme.bodyMedium?.copyWith(color: AppColors.textSecondary),
          ),
          const SizedBox(height: 24),
          TextFormField(
            controller: _email,
            keyboardType: TextInputType.emailAddress,
            autocorrect: false,
            enabled: !_busy,
            textInputAction: TextInputAction.done,
            onFieldSubmitted: (_) => _submit(),
            decoration: const InputDecoration(
              labelText: 'Электронная почта',
              prefixIcon: Icon(Icons.mail_outline),
            ),
            validator: (value) {
              final email = (value ?? '').trim();
              if (email.isEmpty) {
                return 'Укажите почту';
              }
              if (!email.contains('@') || !email.contains('.')) {
                return 'Похоже, в адресе почты опечатка';
              }
              return null;
            },
          ),
          if (_error != null) ...[
            const SizedBox(height: 16),
            Semantics(
              liveRegion: true,
              child: Text(_error!, style: TextStyle(color: AppColors.dangerText)),
            ),
          ],
          const SizedBox(height: 24),
          FilledButton(
            onPressed: _busy ? null : _submit,
            child: _busy
                ? const SizedBox(
                    height: 20,
                    width: 20,
                    child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                  )
                : const Text('Получить ссылку'),
          ),
        ],
      ),
    );
  }
}
