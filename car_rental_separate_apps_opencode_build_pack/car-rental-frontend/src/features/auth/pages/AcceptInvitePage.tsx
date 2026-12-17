import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AuthLayout } from '@/features/auth/components/AuthLayout';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { api } from '@/lib/api-client';

export function AcceptInvitePage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const company = (params.get('company') ?? '').trim();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 8) {
      setError('Password must be at least 8 characters');
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match');
      return;
    }
    setBusy(true);
    try {
      await api('/auth/accept-invite', { method: 'POST', body: { token, newPassword: password } });
      if (company) {
        // Customer portal invite: remember which workspace link this came from
        // so the portal login screen signs into the right business.
        try {
          localStorage.setItem('wh-customer-identity', JSON.stringify({ companySlug: company }));
        } catch {
          /* storage unavailable */
        }
      }
      setDone(true);
    } catch (err: any) {
      setError(err?.message || 'Invite is invalid or expired');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      title="Activate your account"
      subtitle="Set a password to access your customer portal"
      footerLink={{ text: 'Already activated?', actionText: 'Sign in', to: '/login' }}
    >
      {done ? (
        <div className="space-y-4 text-center">
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-semibold text-emerald-800">
            Your account is active. You can sign in now.
          </div>
          {company ? (
            <Link
              to={`/customer/login?company=${encodeURIComponent(company)}`}
              className="text-sm font-bold text-teal-700 hover:underline"
            >
              Sign in to Customer Portal →
            </Link>
          ) : (
            <Link to="/login" className="text-sm font-bold text-teal-700 hover:underline">
              Go to sign in
            </Link>
          )}
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4" noValidate>
          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-semibold text-red-800">
              {error}
            </div>
          )}
          {!token && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-semibold text-amber-900">
              Missing invite token. Ask your rental company for a new link.
            </div>
          )}
          <div>
            <label htmlFor="invite-password" className="field-label">New password</label>
            <Input
              id="invite-password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor="invite-confirm" className="field-label">Confirm password</label>
            <Input
              id="invite-confirm"
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
          </div>
          <Button type="submit" className="w-full" loading={busy} disabled={!token}>
            Activate account
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
