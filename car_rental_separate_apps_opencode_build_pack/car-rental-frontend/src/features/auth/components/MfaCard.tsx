import { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';
import { readPersistedSession } from '@/app/store';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { useToast } from '@/shared/components/feedback/Toast';

interface MfaStatus {
  enabled: boolean;
  enabledAt?: string | null;
}

export function MfaCard() {
  const toast = useToast();
  const [status, setStatus] = useState<MfaStatus | null>(null);
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [recovery, setRecovery] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);

  const token = () => readPersistedSession()?.accessToken;

  const load = async () => {
    try {
      const session = readPersistedSession();
      if (!session?.accessToken) return;
      const res = await api<MfaStatus>('/auth/mfa/status', { token: session.accessToken });
      setStatus(res);
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const startSetup = async () => {
    setBusy(true);
    try {
      const res = await api<{ secret: string; otpauthUrl: string }>('/auth/mfa/setup', {
        method: 'POST',
        token: token(),
      });
      setSetup(res);
      setRecovery(null);
    } catch (e: any) {
      toast(e?.message || 'Could not start MFA setup', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const enable = async () => {
    if (!code.trim()) return;
    setBusy(true);
    try {
      const res = await api<{ recoveryCodes: string[] }>('/auth/mfa/enable', {
        method: 'POST',
        body: { token: code.trim() },
        token: token(),
      });
      setRecovery(res.recoveryCodes);
      setSetup(null);
      setCode('');
      await load();
      toast('Two-factor authentication enabled', 'ok');
    } catch (e: any) {
      toast(e?.message || 'Invalid code', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const disable = async () => {
    if (!password) return;
    setBusy(true);
    try {
      await api('/auth/mfa/disable', {
        method: 'POST',
        body: { password },
        token: token(),
      });
      setPassword('');
      setRecovery(null);
      await load();
      toast('Two-factor authentication disabled', 'ok');
    } catch (e: any) {
      toast(e?.message || 'Could not disable MFA', 'danger');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardTitle>Two-factor authentication</CardTitle>
      <CardDescription>
        Add a 6-digit authenticator code on top of your password. Strongly recommended for owners,
        admins and platform staff.
      </CardDescription>

      <div className="mt-3 space-y-3 text-sm">
        <div className="flex items-center gap-2">
          <span
            className={`inline-block h-2.5 w-2.5 rounded-full ${
              status?.enabled ? 'bg-emerald-500' : 'bg-slate-300'
            }`}
          />
          <span className="font-semibold text-slate-700">
            {status?.enabled ? 'Enabled' : 'Not enabled'}
          </span>
        </div>

        {recovery && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
            <p className="text-xs font-bold text-amber-900">Save these recovery codes now</p>
            <p className="mt-1 text-[11px] text-amber-800">
              Each code works once. They are shown only here.
            </p>
            <div className="mt-2 grid grid-cols-2 gap-1 font-mono text-[11px] text-amber-900">
              {recovery.map((c) => (
                <span key={c}>{c}</span>
              ))}
            </div>
          </div>
        )}

        {!status?.enabled && !setup && (
          <Button type="button" size="sm" loading={busy} onClick={startSetup}>
            Set up authenticator
          </Button>
        )}

        {setup && !status?.enabled && (
          <div className="space-y-2 rounded-xl border border-line bg-slate-50 p-3">
            <p className="text-xs font-semibold text-slate-700">
              Add this secret to Google Authenticator, Authy or 1Password:
            </p>
            <code className="block break-all rounded bg-white p-2 font-mono text-xs">{setup.secret}</code>
            <a
              href={setup.otpauthUrl}
              className="text-[11px] font-semibold text-teal-700 hover:underline"
            >
              Open authenticator app link
            </a>
            <Input
              placeholder="Enter the 6-digit code"
              inputMode="numeric"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
            <Button type="button" size="sm" loading={busy} onClick={enable}>
              Verify and enable
            </Button>
          </div>
        )}

        {status?.enabled && (
          <div className="space-y-2 rounded-xl border border-line bg-slate-50 p-3">
            <p className="text-xs font-semibold text-slate-700">
              Disable MFA (requires your current password)
            </p>
            <Input
              type="password"
              placeholder="Current password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <Button type="button" size="sm" variant="secondary" loading={busy} onClick={disable}>
              Disable MFA
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}
