import React from 'react';
import { useAuthStore } from '@/app/store';
import { ForceChangePasswordForm } from '@/features/auth/components/ForceChangePasswordForm';

export const ForceChangePasswordModal: React.FC = () => {
  const { user } = useAuthStore();

  if (!user || (!user.mustChangePassword && !user.isTemporaryPassword)) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-3xl p-6 shadow-2xl text-slate-900 animate-in fade-in">
        <ForceChangePasswordForm
          userEmail={user.email}
          redirectTo="/login"
        />
      </div>
    </div>
  );
};
