import { AuthLayout } from '@/features/auth/components/AuthLayout';
import { RegisterForm } from '@/features/auth/components/RegisterForm';

export function RegisterPage() {
  return (
    <AuthLayout
      title="Create an account"
      subtitle="Sing up and get 30 day free trial"
      footerLink={{
        text: 'Have any account?',
        actionText: 'Sing in',
        to: '/login',
      }}
    >
      <RegisterForm />
    </AuthLayout>
  );
}
