import React, { useState, useMemo } from 'react';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { api } from '@/lib/api-client';
import { useAuthStore, readPersistedSession } from '@/app/store';

interface ForceChangePasswordFormProps {
  userEmail?: string;
  token?: string;
  onSuccess?: () => void;
  onCancel?: () => void;
  redirectTo?: string;
}

interface StrengthCheck {
  id: string;
  label: string;
  passed: boolean;
}

export function ForceChangePasswordForm({
  userEmail,
  token,
  onSuccess,
  onCancel,
  redirectTo = '/login',
}: ForceChangePasswordFormProps) {
  const logout = useAuthStore((s) => s.logout);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSuccess, setIsSuccess] = useState(false);

  // Compute password criteria
  const checks: StrengthCheck[] = useMemo(() => {
    return [
      { id: 'length', label: '8+ characters', passed: newPassword.length >= 8 },
      { id: 'upper', label: '1 uppercase (A-Z)', passed: /[A-Z]/.test(newPassword) },
      { id: 'lower', label: '1 lowercase (a-z)', passed: /[a-z]/.test(newPassword) },
      { id: 'number', label: '1 number (0-9)', passed: /[0-9]/.test(newPassword) },
      { id: 'special', label: '1 symbol (!@#$)', passed: /[^A-Za-z0-9]/.test(newPassword) },
    ];
  }, [newPassword]);

  const passedCount = checks.filter((c) => c.passed).length;

  const strengthMeta = useMemo(() => {
    if (!newPassword) {
      return { score: 0, label: 'Enter password', color: 'bg-slate-200', text: 'text-slate-400', width: 'w-0' };
    }
    if (passedCount <= 2) {
      return { score: 1, label: 'Weak', color: 'bg-rose-500', text: 'text-rose-600', width: 'w-1/3' };
    }
    if (passedCount <= 4) {
      return { score: 2, label: 'Medium', color: 'bg-amber-500', text: 'text-amber-600', width: 'w-2/3' };
    }
    return { score: 3, label: 'Strong', color: 'bg-emerald-500', text: 'text-emerald-600', width: 'w-full' };
  }, [newPassword, passedCount]);

  const passwordsMatch = confirmPassword.length > 0 && newPassword === confirmPassword;
  const passwordsMismatch = confirmPassword.length > 0 && newPassword !== confirmPassword;
  const isFormValid = newPassword.length >= 8 && passwordsMatch && passedCount >= 3;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (newPassword.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      const activeToken = token || readPersistedSession()?.accessToken;
      await api<{ success: boolean; message: string }>('/auth/force-change-password', {
        method: 'POST',
        body: { newPassword },
        token: activeToken,
      });

      setIsSuccess(true);

      // Perform cleanup and navigation
      setTimeout(async () => {
        if (onSuccess) {
          onSuccess();
        } else {
          await logout();
          const target = `${redirectTo}?changed=true${userEmail ? `&email=${encodeURIComponent(userEmail)}` : ''}`;
          window.location.href = target;
        }
      }, 1200);
    } catch (err: any) {
      setError(err?.message || 'Failed to update password. Please try again.');
      setLoading(false);
    }
  };

  const handleCancel = async () => {
    if (onCancel) {
      onCancel();
    } else {
      await logout();
      window.location.href = redirectTo;
    }
  };

  if (isSuccess) {
    return (
      <div className="text-center py-8 space-y-4 animate-in fade-in zoom-in duration-300">
        <div className="w-16 h-16 mx-auto rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center text-3xl font-bold shadow-inner">
          ✓
        </div>
        <div className="space-y-1">
          <h2 className="text-xl font-extrabold text-slate-900">Password Updated Successfully!</h2>
          <p className="text-xs text-slate-500 font-medium">
            Your new password has been established. Redirecting you to sign in...
          </p>
        </div>
        <div className="pt-2">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-slate-100 text-slate-600 text-xs font-semibold">
            <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
            <span>Redirecting...</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Informational Security Banner */}
      <div className="flex items-start gap-3 rounded-2xl bg-amber-50 border border-amber-200/80 p-3.5 text-left">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/10 text-amber-700 font-extrabold text-base">
          🔒
        </div>
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <h3 className="text-xs font-extrabold text-slate-900">Account Security Requirement</h3>
            {userEmail && (
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-200/60 text-amber-900 truncate max-w-[150px]">
                {userEmail}
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-600 font-medium leading-relaxed">
            Your account was initialized with temporary credentials. Set your new private password below to continue.
          </p>
        </div>
      </div>

      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-800 flex items-center gap-2 animate-in fade-in">
          <span className="font-bold text-rose-600">✕</span>
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        {/* New Password Field */}
        <div>
          <label htmlFor="new-password" className="field-label">
            New Password <span className="text-red-500">*</span>
          </label>
          <div className="relative">
            <Input
              id="new-password"
              type={showNewPassword ? 'text' : 'password'}
              autoComplete="new-password"
              placeholder="Create a strong password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="pr-12"
              required
            />
            <button
              type="button"
              onClick={() => setShowNewPassword(!showNewPassword)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-500 hover:text-slate-800 px-1 py-0.5 rounded"
            >
              {showNewPassword ? 'Hide' : 'Show'}
            </button>
          </div>

          {/* Real-time Password Strength Meter */}
          {newPassword.length > 0 && (
            <div className="mt-2.5 space-y-2">
              <div className="flex items-center justify-between text-[11px] font-bold">
                <span className="text-slate-500">Password Strength</span>
                <span className={strengthMeta.text}>{strengthMeta.label}</span>
              </div>

              {/* Progress Bar */}
              <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${strengthMeta.color} ${strengthMeta.width}`}
                />
              </div>

              {/* Requirements Checklist Pills */}
              <div className="flex flex-wrap gap-1.5 pt-1">
                {checks.map((c) => (
                  <span
                    key={c.id}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-semibold transition-all ${
                      c.passed
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/80 font-bold'
                        : 'bg-slate-100 text-slate-500 border border-transparent'
                    }`}
                  >
                    <span>{c.passed ? '✓' : '•'}</span>
                    <span>{c.label}</span>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Confirm Password Field */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <label htmlFor="confirm-password" className="field-label mb-0">
              Confirm New Password <span className="text-red-500">*</span>
            </label>
            {passwordsMatch && (
              <span className="text-[11px] font-bold text-emerald-600 flex items-center gap-1">
                <span>✓</span> Passwords match
              </span>
            )}
            {passwordsMismatch && (
              <span className="text-[11px] font-semibold text-rose-500">
                Passwords do not match
              </span>
            )}
          </div>
          <div className="relative">
            <Input
              id="confirm-password"
              type={showConfirmPassword ? 'text' : 'password'}
              autoComplete="new-password"
              placeholder="Re-enter your new password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="pr-12"
              required
            />
            <button
              type="button"
              onClick={() => setShowConfirmPassword(!showConfirmPassword)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-500 hover:text-slate-800 px-1 py-0.5 rounded"
            >
              {showConfirmPassword ? 'Hide' : 'Show'}
            </button>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="pt-2 space-y-2.5">
          <Button
            type="submit"
            loading={loading}
            disabled={!isFormValid || loading}
            className="w-full bg-amber-400 hover:bg-amber-500 text-slate-950 font-extrabold text-sm py-3 rounded-2xl shadow-md transition-all border-none disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {loading ? 'Securing Password...' : 'Save New Password & Continue →'}
          </Button>

          <button
            type="button"
            onClick={handleCancel}
            disabled={loading}
            className="w-full py-2 text-xs font-semibold text-slate-500 hover:text-slate-800 transition"
          >
            Cancel & sign in with another account
          </button>
        </div>
      </form>
    </div>
  );
}
