import { Navigate, useSearchParams } from 'react-router-dom';
import { useAuthStore } from '@/app/store';
import { LoginForm } from '@/features/auth/components/LoginForm';
import { AuthLayout } from '@/features/auth/components/AuthLayout';
import { getRedirectPathForUser } from '@/features/auth/hooks/useLogin';

import { ForceChangePasswordForm } from '@/features/auth/components/ForceChangePasswordForm';

export function LoginPage() {
  const [searchParams] = useSearchParams();
  const user = useAuthStore((s) => s.user);
  const hydrated = useAuthStore((s) => s.hydrated);

  const changed = searchParams.get('changed') === 'true';
  const prefillEmail = searchParams.get('email') || '';

  // Intercept temporary password before navigating anywhere
  if (hydrated && user && (user.mustChangePassword === true || user.isTemporaryPassword === true)) {
    return (
      <AuthLayout
        title="Set New Password"
        subtitle="Secure your account with a personal password to activate access"
      >
        <ForceChangePasswordForm
          userEmail={user.email}
          redirectTo="/login"
        />
      </AuthLayout>
    );
  }

  if (hydrated && user) {
    const dest = getRedirectPathForUser(user);
    return <Navigate to={dest} replace />;
  }

  return (
    <AuthLayout
      title="Sign in to your account"
      subtitle="Access Admin Dashboard, Driver Duty, or Operations"
      footerLink={{
        text: "Don't have an account?",
        actionText: 'Register now',
        to: '/register',
      }}
    >
      {changed && (
        <div className="mb-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs font-semibold text-emerald-800 shadow-xs flex items-center gap-2">
          <span className="font-bold text-emerald-600">✓</span>
          <span>Password updated successfully! Please sign in with your new password.</span>
        </div>
      )}
      <LoginForm defaultEmail={prefillEmail} />
    </AuthLayout>
  );
}
