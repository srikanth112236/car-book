import { useSearchParams } from 'react-router-dom';
import { AuthLayout } from '@/features/auth/components/AuthLayout';
import { ResetPasswordForm } from '@/features/auth/components/ResetPasswordForm';

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  return (
    <AuthLayout
      title="Reset password"
      subtitle="Choose a strong new password for your account"
      footerLink={{
        text: 'Remembered your password?',
        actionText: 'Sign in',
        to: '/login',
      }}
    >
      <ResetPasswordForm initialToken={params.get('token') ?? ''} />
    </AuthLayout>
  );
}
