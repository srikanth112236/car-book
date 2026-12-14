import { useMutation } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '@/app/store';
import { useToast } from '@/shared/components/feedback/Toast';
import { ApiError } from '@/lib/api-client';
import { landingForRole } from '@/app/roles';

export function getRedirectPathForUser(user: any): string {
  if (!user) return '/login';
  if (user?.isDriver === true || Boolean(user?.driverId)) return '/driver/duty';
  if (user.tenantStatus === 'trial_pending_payment') return '/admin/saas-billing';
  return landingForRole(user.role, user.isPlatformSuperAdmin === true);
}

export function useLogin() {
  const login = useAuthStore((s) => s.login);
  const toast = useToast();
  const navigate = useNavigate();

  return useMutation({
    mutationFn: ({ email, password, companyId, mfaToken }: { email: string; password: string; companyId?: string; mfaToken?: string }) =>
      login(email, password, companyId, mfaToken),
    onSuccess: (result) => {
      if (result?.requiresWorkspaceSelection || result?.requiresMfa) return;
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
