import { useMutation } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '@/app/store';
import { useToast } from '@/shared/components/feedback/Toast';
import { ApiError } from '@/lib/api-client';

export function getRedirectPathForUser(user: any): string {
  if (!user) return '/login';
  const role = (user.role || '').toUpperCase();

  // 0. Platform SuperAdmin -> SuperAdmin Control Center
  if (user.isPlatformSuperAdmin === true || role === 'SUPERADMIN') {
    return '/superadmin/dashboard';
  }

  // 1. Driver -> Driver Duty Console
  if (role === 'DRIVER' || user?.isDriver === true || Boolean(user?.driverId)) {
    return '/driver/duty';
  }

  // 2. Customer -> Customer Portal Dashboard
  if (role === 'CUSTOMER') {
    return '/customer/dashboard';
  }

  // 3. Sales Partner -> Partner Dashboard
  if (role === 'SALES_PARTNER') {
    return '/partner/dashboard';
  }

  // 3.5. Sales Executive -> Sales Portal Dashboard
  if (role === 'SALES_EXECUTIVE' || role === 'SALES_REP') {
    return '/sales/dashboard';
  }

  // 4. Support Engineer -> Support Workspace
  if (role === 'SUPPORT_ENGINEER') {
    return '/support/workspace';
  }

  // 5. Tenant Admin & Staff -> Admin Operations Dashboard
  return '/admin/dashboard';
}

export function useLogin() {
  const login = useAuthStore((s) => s.login);
  const toast = useToast();
  const navigate = useNavigate();

  return useMutation({
    mutationFn: ({ email, password }: { email: string; password: string }) => login(email, password),
    onSuccess: () => {
      const user = useAuthStore.getState().user;
      if (user?.mustChangePassword === true || user?.isTemporaryPassword === true) {
        toast('Temporary credentials detected. Please set your new password.', 'info');
      } else {
        toast('Welcome back', 'ok');
      }
      const dest = getRedirectPathForUser(user);
      navigate(dest, { replace: true });
    },
    onError: (err: unknown) => {
      toast(err instanceof ApiError ? err.message : 'Login failed', 'danger');
    },
  });
}
