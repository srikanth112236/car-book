import { api } from '@/lib/api-client';
import type { SessionUser } from '@/app/store';

export const authApi = {
  me: () => api<SessionUser>('/auth/me'),
  forgotPassword: (email: string) =>
    api<{ success: boolean }>('/auth/forgot-password', {
      method: 'POST',
      body: { email },
    }),
  resetPassword: (token: string, newPassword: string) =>
    api<{ success: boolean }>('/auth/reset-password', {
      method: 'POST',
      body: { token, newPassword },
    }),
  changePassword: (currentPassword: string, newPassword: string) =>
    api<{ success: boolean }>('/auth/change-password', {
      method: 'POST',
      body: { currentPassword, newPassword },
    }),
};
