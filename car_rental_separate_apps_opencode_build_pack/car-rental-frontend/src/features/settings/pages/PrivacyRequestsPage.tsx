import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Badge } from '@/shared/components/ui/Badge';
import { Input } from '@/shared/components/ui/Input';
import { useToast } from '@/shared/components/feedback/Toast';
import { api } from '@/lib/api-client';

interface PrivacyRequestRow {
  _id: string;
  type: string;
  status: string;
  notes?: string;
  ownerEmail?: string;
  legalHold?: boolean;
  dueAt?: string;
  completedAt?: string;
  resolutionNote?: string;
  overdue?: boolean;
  customer?: { _id?: string; name?: string; customerNumber?: string; phone?: string; email?: string } | null;
}

interface PrivacySummary {
  total: number;
  pending: number;
  inProgress: number;
  completed: number;
  rejected: number;
  overdue: number;
  legalHold: number;
  retentionDue: number;
}

interface RetentionPreview {
  total: number;
  bytes: number;
  legalHoldSkipped: number;
  categories: { category: string; count: number; bytes: number; legalHoldSkipped: number }[];
}

interface RetentionPolicy {
  destructiveDeletionApproved: boolean;
  deletionRequiresOwnerApproval: boolean;
  approvedBy?: string;
  approvedAt?: string;
  approvalNote?: string;
  expiresAt?: string;
  revokedBy?: string;
  revokedAt?: string;
  lastExecutedAt?: string;
  lastDeleted?: number;
  totalDeleted?: number;
  approvalDays?: number;
  maxDeleteBatch?: number;
}

const STATUS_TONE: Record<string, 'ok' | 'warn' | 'danger' | 'neutral'> = {
  completed: 'ok',
  pending: 'warn',
  in_progress: 'warn',
  processing: 'warn',
  rejected: 'danger',
};

export function PrivacyRequestsPage() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ customerId: '', type: 'erasure', notes: '' });
  const [signOff, setSignOff] = useState({ confirmation: '', notes: '' });

  const requestsQuery = useQuery({
    queryKey: ['privacy-requests'],
    queryFn: () => api<PrivacyRequestRow[]>('/privacy/requests'),
  });
  const summaryQuery = useQuery({
    queryKey: ['privacy-summary'],
    queryFn: () => api<PrivacySummary>('/privacy/requests/summary'),
  });
  const retentionQuery = useQuery({
    queryKey: ['privacy-retention'],
    queryFn: () => api<RetentionPreview>('/privacy/retention/preview'),
  });
  const runsQuery = useQuery({
    queryKey: ['privacy-retention-runs'],
    queryFn: () => api<any[]>('/privacy/retention/runs'),
  });
  const policyQuery = useQuery({
    queryKey: ['privacy-retention-policy'],
    queryFn: () => api<RetentionPolicy>('/privacy/retention/policy'),
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['privacy-requests'] });
    void queryClient.invalidateQueries({ queryKey: ['privacy-summary'] });
    void queryClient.invalidateQueries({ queryKey: ['privacy-retention'] });
    void queryClient.invalidateQueries({ queryKey: ['privacy-retention-runs'] });
    void queryClient.invalidateQueries({ queryKey: ['privacy-retention-policy'] });
  };

  const create = useMutation({
    mutationFn: () => api('/privacy/requests', { method: 'POST', body: form }),
    onSuccess: () => {
      toast('Privacy request recorded', 'ok');
      setForm({ customerId: '', type: 'erasure', notes: '' });
      refresh();
    },
    onError: (err: any) => toast(err?.message || 'Could not record the request', 'danger'),
  });

  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, any> }) =>
      api(`/privacy/requests/${id}`, { method: 'PATCH', body }),
    onSuccess: () => {
      toast('Privacy request updated', 'ok');
      refresh();
    },
    onError: (err: any) => toast(err?.message || 'Could not update the request', 'danger'),
  });

  const execute = useMutation({
    mutationFn: (id: string) => api(`/privacy/requests/${id}/execute`, { method: 'POST' }),
    onSuccess: () => {
      toast('Request executed', 'ok');
      refresh();
    },
    onError: (err: any) => toast(err?.message || 'Could not execute the request', 'danger'),
  });

  const runRetention = useMutation({
    mutationFn: () => api('/privacy/retention/run', { method: 'POST', body: {} }),
    onSuccess: () => {
      toast('Retention dry-run recorded', 'ok');
      refresh();
    },
    onError: (err: any) => toast(err?.message || 'Could not run retention', 'danger'),
  });

  const approveRetention = useMutation({
    mutationFn: () =>
      api('/privacy/retention/approve', {
        method: 'POST',
        body: { confirmation: signOff.confirmation, notes: signOff.notes },
      }),
    onSuccess: () => {
      toast('Destructive retention deletion approved', 'ok');
      setSignOff({ confirmation: '', notes: '' });
      refresh();
    },
    onError: (err: any) => toast(err?.message || 'Could not record owner sign-off', 'danger'),
  });

  const revokeRetention = useMutation({
    mutationFn: () => api('/privacy/retention/revoke', { method: 'POST' }),
    onSuccess: () => {
      toast('Owner sign-off revoked', 'ok');
      refresh();
    },
    onError: (err: any) => toast(err?.message || 'Could not revoke owner sign-off', 'danger'),
  });

  const executeRetention = useMutation({
    mutationFn: () => api<any>('/privacy/retention/run', { method: 'POST', body: { dryRun: false } }),
    onSuccess: (result: any) => {
      toast(`Retention deletion removed ${result?.deleted ?? 0} item(s)`, 'ok');
      refresh();
    },
    onError: (err: any) => toast(err?.message || 'Could not execute retention deletion', 'danger'),
  });

  const summary = summaryQuery.data;
  const rows = requestsQuery.data ?? [];
  const retention = retentionQuery.data;
  const policy = policyQuery.data;
  const approved = Boolean(policy?.destructiveDeletionApproved);

  const assignOwner = (row: PrivacyRequestRow) => {
    const owner = window.prompt('Owner email (DPO / privacy lead)', row.ownerEmail || '');
    if (owner === null) return;
    update.mutate({ id: row._id, body: { ownerEmail: owner.trim() } });
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Privacy and data requests"
        description="DPDP / GDPR request queue, owner and SLA tracking, legal holds, retention preview and owner-signed destructive deletion."
        actions={
          <Button loading={runRetention.isPending} onClick={() => runRetention.mutate()}>
            Run retention dry-run
          </Button>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: 'Open', value: (summary?.pending ?? 0) + (summary?.inProgress ?? 0) },
          { label: 'Overdue', value: summary?.overdue ?? 0 },
          { label: 'Legal hold', value: summary?.legalHold ?? 0 },
          { label: 'Retention due', value: summary?.retentionDue ?? 0 },
        ].map((card) => (
          <div key={card.label} className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">{card.label}</p>
            <p className="mt-1 text-2xl font-black text-slate-900">{card.value}</p>
          </div>
        ))}
      </div>

      <Card className="p-4">
        <CardTitle>Record a request</CardTitle>
        <div className="mt-3 grid gap-3 md:grid-cols-4">
          <Input
            placeholder="Customer ID"
            value={form.customerId}
            onChange={(e) => setForm({ ...form, customerId: e.target.value })}
          />
          <select
            value={form.type}
            onChange={(e) => setForm({ ...form, type: e.target.value })}
            className="h-11 rounded-lg border border-slate-200 px-3 text-sm"
          >
            <option value="erasure">Erasure</option>
            <option value="rectification">Rectification</option>
            <option value="export">Export</option>
          </select>
          <Input
            placeholder="Notes (optional)"
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
          />
          <Button loading={create.isPending} disabled={!form.customerId.trim()} onClick={() => create.mutate()}>
            Add to queue
          </Button>
        </div>
      </Card>

      <Card>
        <CardTitle>Request queue ({rows.length})</CardTitle>
        {requestsQuery.isLoading ? (
          <p className="mt-3 text-sm text-slate-500">Loading requests…</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[1000px] text-left text-xs">
              <thead className="border-b border-slate-200 text-[10px] uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-3">Customer</th>
                  <th className="py-2 pr-3">Type</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Due</th>
                  <th className="py-2 pr-3">Owner</th>
                  <th className="py-2 pr-3">Hold</th>
                  <th className="py-2">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((row) => (
                  <tr key={row._id}>
                    <td className="py-3 pr-3">
                      <div className="font-bold text-slate-900">{row.customer?.name || 'Unknown customer'}</div>
                      <div className="text-[11px] text-slate-500">{row.customer?.customerNumber || row.customer?._id || ''}</div>
                    </td>
                    <td className="py-3 pr-3 capitalize">{row.type}</td>
                    <td className="py-3 pr-3">
                      <Badge tone={STATUS_TONE[row.status] ?? 'neutral'}>{row.status.replace('_', ' ')}</Badge>
                      {row.overdue && row.status !== 'completed' && (
                        <div className="mt-1 text-[10px] font-bold text-red-600">OVERDUE</div>
                      )}
                    </td>
                    <td className="py-3 pr-3 text-slate-600">
                      {row.dueAt ? new Date(row.dueAt).toLocaleDateString() : '—'}
                    </td>
                    <td className="py-3 pr-3">{row.ownerEmail || <span className="text-slate-400">Unassigned</span>}</td>
                    <td className="py-3 pr-3">
                      <Badge tone={row.legalHold ? 'danger' : 'neutral'}>{row.legalHold ? 'On hold' : 'No'}</Badge>
                    </td>
                    <td className="py-3">
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="secondary" onClick={() => assignOwner(row)}>Assign owner</Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => update.mutate({ id: row._id, body: { legalHold: !row.legalHold } })}
                        >
                          {row.legalHold ? 'Release hold' : 'Legal hold'}
                        </Button>
                        {row.status !== 'completed' && row.status !== 'rejected' && (
                          <>
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => update.mutate({ id: row._id, body: { status: 'in_progress' } })}
                            >
                              Start
                            </Button>
                            <Button
                              size="sm"
                              disabled={Boolean(row.legalHold)}
                              onClick={() => {
                                if (window.confirm('Execute this request? Erasure anonymises the customer record.')) {
                                  execute.mutate(row._id);
                                }
                              }}
                            >
                              Execute
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              onClick={() => update.mutate({ id: row._id, body: { status: 'rejected', resolutionNote: 'Rejected by privacy owner' } })}
                            >
                              Reject
                            </Button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr><td colSpan={7} className="py-8 text-center text-slate-500">No privacy requests yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card>
          <CardTitle>Retention preview</CardTitle>
          <p className="mt-1 text-xs text-slate-500">
            Items past their retention date. Legal-hold items are excluded. Deletion requires owner sign-off below.
          </p>
          <dl className="mt-3 grid grid-cols-3 gap-3 text-xs">
            <div><dt className="text-slate-500">Items</dt><dd className="text-lg font-black">{retention?.total ?? 0}</dd></div>
            <div><dt className="text-slate-500">Size</dt><dd className="text-lg font-black">{Math.round((retention?.bytes ?? 0) / 1024)} KB</dd></div>
            <div><dt className="text-slate-500">Legal hold</dt><dd className="text-lg font-black">{retention?.legalHoldSkipped ?? 0}</dd></div>
          </dl>
          <ul className="mt-3 space-y-1 text-xs">
            {(retention?.categories ?? []).map((row) => (
              <li key={row.category} className="flex justify-between rounded bg-slate-50 px-3 py-2">
                <span className="font-semibold capitalize">{row.category}</span>
                <span>{row.count} · {Math.round(row.bytes / 1024)} KB</span>
              </li>
            ))}
          </ul>
        </Card>
        <Card>
          <CardTitle>Recent retention runs</CardTitle>
          <ul className="mt-3 space-y-2 text-xs">
            {(runsQuery.data ?? []).slice(0, 8).map((run) => (
              <li key={run._id} className="rounded border border-slate-200 px-3 py-2">
                <div className="flex justify-between">
                  <span className="font-semibold">{run.runAt ? new Date(run.runAt).toLocaleString() : '—'}</span>
                  <Badge tone={run.dryRun ? 'warn' : 'ok'}>{run.dryRun ? 'Dry run' : 'Executed'}</Badge>
                </div>
                <p className="text-slate-500">
                  {run.total} item(s) · {run.legalHoldSkipped} hold(s) skipped
                  {run.dryRun ? '' : ` · ${run.deleted ?? 0} deleted`}
                </p>
              </li>
            ))}
            {(runsQuery.data ?? []).length === 0 && <li className="text-slate-500">No runs yet.</li>}
          </ul>
        </Card>
      </div>

      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>Owner sign-off for destructive deletion</CardTitle>
            <p className="mt-1 max-w-2xl text-xs text-slate-500">
              Once signed off, the daily retention sweep permanently deletes media past its retention
              date, excluding legal holds. Approval is audited, expires after {policy?.approvalDays ?? 90} days
              and can be revoked at any time. Up to {policy?.maxDeleteBatch ?? 500} items are deleted per run.
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
              <span data-testid="retention-policy-status">
                <Badge tone={approved ? 'danger' : 'neutral'}>
                  {approved ? 'Deletion approved' : 'Deletion not approved'}
                </Badge>
              </span>
              {approved && policy?.approvedBy && (
                <span className="text-slate-500">
                  by {policy.approvedBy}
                  {policy.approvedAt ? ` · ${new Date(policy.approvedAt).toLocaleString()}` : ''}
                  {policy.expiresAt ? ` · expires ${new Date(policy.expiresAt).toLocaleDateString()}` : ''}
                </span>
              )}
              {!approved && policy?.revokedAt && (
                <span className="text-slate-500">
                  revoked by {policy.revokedBy} · {new Date(policy.revokedAt).toLocaleString()}
                </span>
              )}
              {(policy?.totalDeleted ?? 0) > 0 && (
                <span className="text-slate-500">Total deleted: {policy?.totalDeleted}</span>
              )}
            </div>
          </div>
          {approved ? (
            <Button
              variant="secondary"
              loading={revokeRetention.isPending}
              onClick={() => revokeRetention.mutate()}
            >
              Revoke sign-off
            </Button>
          ) : null}
        </div>

        {!approved ? (
          <div className="mt-4 grid gap-3 md:grid-cols-[220px_1fr_auto] md:items-end">
            <label className="space-y-1 text-xs font-semibold text-slate-600">
              <span>Type DELETE to confirm</span>
              <Input
                data-testid="retention-confirmation"
                value={signOff.confirmation}
                onChange={(event) => setSignOff((prev) => ({ ...prev, confirmation: event.target.value }))}
                placeholder="DELETE"
              />
            </label>
            <label className="space-y-1 text-xs font-semibold text-slate-600">
              <span>Sign-off note (optional)</span>
              <Input
                data-testid="retention-note"
                value={signOff.notes}
                onChange={(event) => setSignOff((prev) => ({ ...prev, notes: event.target.value }))}
                placeholder="DPO / owner reference"
              />
            </label>
            <Button
              data-testid="retention-approve"
              variant="danger"
              disabled={signOff.confirmation.trim().toUpperCase() !== 'DELETE'}
              loading={approveRetention.isPending}
              onClick={() => approveRetention.mutate()}
            >
              Approve deletion
            </Button>
          </div>
        ) : (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button
              data-testid="retention-execute"
              variant="danger"
              loading={executeRetention.isPending}
              disabled={(retention?.total ?? 0) === 0}
              onClick={() => {
                if (window.confirm(
                  `Permanently delete ${retention?.total ?? 0} expired item(s)? Legal holds stay protected.`,
                )) {
                  executeRetention.mutate();
                }
              }}
            >
              Delete {retention?.total ?? 0} expired item(s) now
            </Button>
            <p className="text-xs text-slate-500">
              The daily scheduler performs the same destructive sweep automatically while this sign-off is active.
            </p>
          </div>
        )}
      </Card>
    </div>
  );
}
