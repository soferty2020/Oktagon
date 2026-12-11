import { AuthCard } from '@/components/auth-card';
import { ForgotPasswordForm } from './forgot-password-form';

export const metadata = {
  title: 'Восстановление пароля — OCTAGON',
};

/** Запрос ссылки для сброса пароля (#240). Страница публичная. */
export default function ForgotPasswordPage() {
  return (
    <AuthCard
      title="Восстановление пароля"
      subtitle="Укажите email, с которым входите в OCTAGON: пришлём ссылку для нового пароля."
    >
      <ForgotPasswordForm />
    </AuthCard>
  );
}
