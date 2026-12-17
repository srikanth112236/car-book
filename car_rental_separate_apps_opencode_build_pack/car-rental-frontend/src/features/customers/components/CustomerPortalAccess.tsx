import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { customersApi, type PortalAccess } from '@/features/customers/api/customers.api';
import { useCan } from '@/app/permissions';
import { ApiError } from '@/lib/api-client';
import { Card, CardTitle, CardDescription } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { useToast } from '@/shared/components/feedback/Toast';
import { fmtDateTime } from '@/lib/format';

function toneFor(status: PortalAccess['status']): 'ok' | 'warn' | 'danger' | 'neutral' {
  if (status === 'active') return 'ok';
  if (status === 'invite_sent' || status === 'temporary_password') return 'warn';
  if (status === 'inactive') return 'danger';
  return 'neutral';
}

/**
 * Admin "Portal access" card: shows whether the customer has a working portal
 * login, re-issues the activation link and resets the temporary password.
 */
export function CustomerPortalAccess({ customer }: { customer: { _id: string; name: string } }) {
  const can = useCan();
  const toast = useToast();
  const qc = useQueryClient();
  const queryKey = ['customer', 'portal-access', customer._id];
  const { data: access, isLoading, error, refetch } = useQuery({
    queryKey,
    queryFn: () => customersApi.portalAccess(customer._id),
  });

  const [inviteUrl, setInviteUrl] = useState('');
  const [tempPassword, setTempPassword] = useState('');
  const [tempEmail, setTempEmail] = useState('');

  const invite = useMutation({
    mutationFn: () => customersApi.resendPortalInvite(customer._id),
    onSuccess: (res) => {
      setInviteUrl(res.inviteUrl);
      setTempPassword('');
      qc.setQueryData(queryKey, res.portalAccess);
      toast('Portal invite link generated', 'ok');
    },
    onError: (err: unknown) => toast(err instanceof ApiError ? err.message : 'Could not generate invite link', 'danger'),
  });

  const reset = useMutation({
    mutationFn: () => customersApi.resetPortalPassword(customer._id),
    onSuccess: (res) => {
      setTempPassword(res.tempPassword);
      setTempEmail(res.email);
      setInviteUrl('');
      qc.setQueryData(queryKey, res.portalAccess);
      toast('Temporary password generated', 'ok');
    },
    onError: (err: unknown) => toast(err instanceof ApiError ? err.message : 'Could not reset password', 'danger'),
  });

  const copy = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast(`${label} copied`, 'ok');
    } catch {
      toast('Copy unavailable — select the text and copy it manually', 'danger');
    }
  };

  if (isLoading) {
    return (
      <Card>
        <CardTitle>Portal access</CardTitle>
        <p className="mt-2 text-sm text-ink-mute">Checking portal login…</p>
      </Card>
    );
  }

  if (error || !access) {
    return (
      <Card>
        <CardTitle>Portal access</CardTitle>
        <p className="mt-2 text-sm text-danger">{(error as any)?.message || 'Could not load portal access'}</p>
        <Button size="sm" variant="secondary" className="mt-3" onClick={() => void refetch()}>
          Retry
        </Button>
      </Card>
    );
  }

  const editable = can('customers.edit');
  const busy = invite.isPending || reset.isPending;

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2" data-testid="customer-portal-access">
      <Card>
        <div className="flex items-start justify-between gap-3">
          <div>
            <CardTitle>Portal access</CardTitle>
            <CardDescription>Customer Portal sign-in for {access.customerName || customer.name}</CardDescription>
          </div>
          <span data-testid="portal-access-status">
            <Badge tone={toneFor(access.status)}>{access.statusLabel}</Badge>
          </span>
        </div>
        <dl className="mt-4 space-y-2.5 text-sm">
          <div className="flex justify-between gap-4">
            <dt className="text-ink-mute">Portal email</dt>
            <dd className="font-medium" data-testid="portal-access-email">{access.email || '—'}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-ink-mute">Login</dt>
            <dd className="font-medium">{access.hasLogin ? (access.userId ? `Linked (${access.userId.slice(-6)})` : 'Linked') : 'Not created yet'}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-ink-mute">Last sign-in</dt>
            <dd className="font-medium">{access.lastLoginAt ? fmtDateTime(access.lastLoginAt) : 'Never'}</dd>
          </div>
          {access.invitePending && access.inviteExpiresAt && (
            <div className="flex justify-between gap-4">
              <dt className="text-ink-mute">Invite expires</dt>
              <dd className="font-medium">{fmtDateTime(access.inviteExpiresAt)}</dd>
            </div>
          )}
        </dl>
        <p className="mt-3 rounded-md bg-[#f7f9f8] p-3 text-xs text-ink-soft">
          Customers sign in at <span className="font-mono font-semibold">{access.loginPath}</span> with this email and
          their own password. If a temporary password is issued, the portal asks them to set a new password on first
          sign-in.
        </p>
      </Card>

      <Card>
        <CardTitle>{access.hasLogin ? 'Invite & password controls' : 'Create portal login'}</CardTitle>
        {!access.hasLogin && (
          <p className="mt-2 text-sm text-ink-soft">
            This customer has no portal login yet. Send an invite to create the login and a one-time activation link.
          </p>
        )}
        {editable ? (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              size="sm"
              loading={invite.isPending}
              disabled={busy}
              onClick={() => void invite.mutate()}
              data-testid="portal-resend-invite"
            >
              {access.hasLogin ? 'Resend invite' : 'Create login & send invite'}
            </Button>
            {access.hasLogin && (
              <Button
                size="sm"
                variant="secondary"
                loading={reset.isPending}
                disabled={busy}
                onClick={() => void reset.mutate()}
                data-testid="portal-reset-password"
              >
                Reset temporary password
              </Button>
            )}
          </div>
        ) : (
          <p className="mt-2 text-xs text-ink-mute">You need the “Edit customers” permission to manage portal access.</p>
        )}

        {inviteUrl && (
          <div className="mt-4 space-y-2 rounded-xl border border-line bg-[#f7f9f8] p-3" data-testid="portal-invite-block">
            <span className="block text-[10px] font-bold uppercase tracking-wider text-ink-mute">
              Portal invite link — valid for 7 days
            </span>
            <input
              id="portal-invite-url"
              data-testid="portal-invite-url"
              readOnly
              value={inviteUrl}
              onFocus={(e) => e.currentTarget.select()}
              className="w-full rounded-md border border-line bg-surface px-2.5 py-2 font-mono text-[11px] text-ink"
            />
            <p className="text-[11px] text-ink-mute">
              Opening the link lets the customer set their password and signs them into this workspace automatically.
            </p>
            <Button size="sm" variant="secondary" onClick={() => void copy(inviteUrl, 'Invite link')}>
              Copy link
            </Button>
          </div>
        )}

        {tempPassword && (
          <div className="mt-4 space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3" data-testid="portal-temp-password-block">
            <span className="block text-[10px] font-bold uppercase tracking-wider text-amber-900">
              Temporary password — shown once
            </span>
            <input
              id="portal-temp-password"
              data-testid="portal-temp-password"
              readOnly
              value={tempPassword}
              onFocus={(e) => e.currentTarget.select()}
              className="w-full rounded-md border border-amber-200 bg-white px-2.5 py-2 font-mono text-xs text-ink"
            />
            <p className="text-[11px] text-amber-900">
              Share this with the customer for <span className="font-mono">{tempEmail || access.email}</span>. They must
              set a new password when they first sign in; it will not be shown again.
            </p>
            <Button size="sm" variant="secondary" onClick={() => void copy(tempPassword, 'Temporary password')}>
              Copy password
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}
