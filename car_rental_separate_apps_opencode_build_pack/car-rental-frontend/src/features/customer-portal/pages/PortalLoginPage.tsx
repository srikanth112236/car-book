import { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { usePortalStore } from '@/features/customer-portal/store';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { PhoneInput } from '@/shared/components/ui/PhoneInput';
import { AuthLayout } from '@/features/auth/components/AuthLayout';

import { ForceChangePasswordForm } from '@/features/auth/components/ForceChangePasswordForm';

export function PortalLoginPage() {
  const phone = usePortalStore((s) => s.phone);
  const login = usePortalStore((s) => s.login);
  const loading = usePortalStore((s) => s.loading);
  const error = usePortalStore((s) => s.error);
  const pendingChangeSession = usePortalStore((s) => s.pendingChangeSession);
  const clearPendingChangeSession = usePortalStore((s) => s.clearPendingChangeSession);

  const [inputMode, setInputMode] = useState<'phone' | 'email'>('phone');
  const [value, setValue] = useState('');
  const [emailVal, setEmailVal] = useState('');
  const [passwordVal, setPasswordVal] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [justChanged, setJustChanged] = useState(false);

  if (phone) return <Navigate to="/customer" replace />;

  // Intercept temporary password before navigating anywhere
  if (pendingChangeSession) {
    return (
      <AuthLayout
        title="Set New Password"
        subtitle="Please establish your private customer password to activate your account"
      >
        <ForceChangePasswordForm
          userEmail={pendingChangeSession.email}
          token={pendingChangeSession.accessToken}
          redirectTo="/customer/login"
          onSuccess={() => {
            clearPendingChangeSession();
            setJustChanged(true);
            setPasswordVal('');
          }}
          onCancel={() => {
            clearPendingChangeSession();
          }}
        />
      </AuthLayout>
    );
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const finalVal = inputMode === 'phone' ? value : emailVal;
    if (finalVal.trim() && passwordVal.trim()) {
      void login(finalVal, passwordVal);
    }
  };

  return (
    <AuthLayout
      title="Customer Sign In"
      subtitle="Enter your mobile number or email AND account password to sign in securely"
      footerLink={{
        text: 'Need a new customer account?',
        actionText: 'Register now',
        to: '/register',
      }}
    >
      {justChanged && (
        <div className="mb-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs font-semibold text-emerald-800 shadow-xs flex items-center gap-2 animate-in fade-in">
          <span className="font-bold text-emerald-600">✓</span>
          <span>Password updated successfully! Please sign in with your new password.</span>
        </div>
      )}
      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        {/* Toggle Mode: Phone vs Email */}
        <div className="flex rounded-xl bg-slate-100 p-1 text-xs font-bold">
          <button
            type="button"
            onClick={() => setInputMode('phone')}
            className={`flex-1 py-1.5 rounded-lg transition ${
              inputMode === 'phone' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            🇮🇳 Mobile (+91)
          </button>
          <button
            type="button"
            onClick={() => setInputMode('email')}
            className={`flex-1 py-1.5 rounded-lg transition ${
              inputMode === 'email' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            ✉️ Email Address
          </button>
        </div>

        {inputMode === 'phone' ? (
          <div>
            <label htmlFor="portal-phone" className="field-label">
              Mobile Number (+91)
            </label>
            <PhoneInput
              id="portal-phone"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </div>
        ) : (
          <div>
            <label htmlFor="portal-email" className="field-label">
              Email Address
            </label>
            <Input
              id="portal-email"
              type="email"
              placeholder="customer@company.local"
              value={emailVal}
              onChange={(e) => setEmailVal(e.target.value)}
            />
          </div>
        )}

        {/* Password Input Field with Toggle */}
        <div>
          <div className="flex justify-between items-center mb-1">
            <label htmlFor="portal-password" className="field-label">
              Account Password <span className="text-red-500">*</span>
            </label>
          </div>
          <div className="relative">
            <Input
              id="portal-password"
              type={showPassword ? 'text' : 'password'}
              placeholder="••••••••"
              value={passwordVal}
              onChange={(e) => setPasswordVal(e.target.value)}
              className="pr-10"
              required
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-500 hover:text-slate-800"
            >
              {showPassword ? 'Hide' : 'Show'}
            </button>
          </div>
        </div>

        {error && (
          <div role="alert" className="rounded-2xl bg-red-50 p-3.5 text-xs font-bold text-red-700 border border-red-200 flex items-center gap-2">
            <span>✕</span>
            <span>{error}</span>
          </div>
        )}

        <Button
          type="submit"
          loading={loading}
          disabled={(inputMode === 'phone' ? value.length < 5 : !emailVal.trim()) || !passwordVal.trim()}
          className="w-full bg-amber-400 hover:bg-amber-500 text-slate-950 font-extrabold text-sm py-3 rounded-2xl shadow-md transition-all border-none"
        >
          Sign In to Customer Portal →
        </Button>
      </form>
    </AuthLayout>
  );
}
