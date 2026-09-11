import { useMutation } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { authApi } from '@/features/auth/api/auth.api';
import { useAuthStore } from '@/app/store';
import { useToast } from '@/shared/components/feedback/Toast';
import { ApiError } from '@/lib/api-client';

function errMsg(err: unknown, fallback: string) {
  return err instanceof ApiError ? err.message : fallback;
}

export function useForgotPassword() {
  const toast = useToast();
  return useMutation({
    mutationFn: (email: string) => authApi.forgotPassword(email),
    onSuccess: () => toast('If the email exists, reset instructions were sent', 'ok'),
    onError: (err: unknown) => toast(errMsg(err, 'Request failed'), 'danger'),
  });
}

export function useResetPassword() {
  const toast = useToast();
  const navigate = useNavigate();
  return useMutation({
    mutationFn: ({ token, newPassword }: { token: string; newPassword: string }) =>
      authApi.resetPassword(token, newPassword),
    onSuccess: () => {
      toast('Password reset — please sign in', 'ok');
      navigate('/login');
    },
    onError: (err: unknown) => toast(errMsg(err, 'Reset failed'), 'danger'),
  });
}

export function useChangePassword() {
  const toast = useToast();
  const logout = useAuthStore((s) => s.logout);
  const navigate = useNavigate();
  return useMutation({
    mutationFn: ({ currentPassword, newPassword }: { currentPassword: string; newPassword: string }) =>
      authApi.changePassword(currentPassword, newPassword),
    onSuccess: async () => {
      // password change revokes all tokens server-side → re-login
      toast('Password changed — please sign in again', 'ok');
      await logout();
      navigate('/login');
    },
    onError: (err: unknown) => toast(errMsg(err, 'Change failed'), 'danger'),
  });
}
