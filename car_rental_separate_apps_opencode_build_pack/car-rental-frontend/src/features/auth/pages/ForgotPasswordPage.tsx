import { AuthLayout } from '@/features/auth/components/AuthLayout';
import { ForgotPasswordForm } from '@/features/auth/components/ForgotPasswordForm';

export function ForgotPasswordPage() {
  return (
    <AuthLayout
      title="Forgot password"
      subtitle="We'll email you a secure link to reset your password"
      footerLink={{
        text: 'Remembered your password?',
        actionText: 'Sign in',
        to: '/login',
      }}
    >
      <ForgotPasswordForm />
    </AuthLayout>
  );
}
