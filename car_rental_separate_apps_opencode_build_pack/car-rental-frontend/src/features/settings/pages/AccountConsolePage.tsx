import { useEffect, useMemo, useState } from 'react';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Badge } from '@/shared/components/ui/Badge';
import { useToast } from '@/shared/components/feedback/Toast';
import { api } from '@/lib/api-client';

type Account = {
  accountId: string;
  name: string;
  ownerUserId: string;
  billingEmail?: string;
  billingContactName?: string;
  billingContactPhone?: string;
  billingAddress?: string;
  gstin?: string;
  currency?: string;
  billingCycle?: string;
  status?: string;
  workspaceCount?: number;
  memberCount?: number;
  isOwner?: boolean;
};

export function AccountConsolePage() {
  const toast = useToast();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [workspaces, setWorkspaces] = useState<any[]>([]);
  const [selected, setSelected] = useState('');
  const [consolidated, setConsolidated] = useState<any>(null);
  const [members, setMembers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<any>({});

  const load = async () => {
    setLoading(true);
    try {
      const res = await api<{ accounts: Account[]; workspaces: any[] }>('/accounts/mine');
      setAccounts(res.accounts ?? []);
      setWorkspaces(res.workspaces ?? []);
      const next = selected && res.accounts.some((a) => a.accountId === selected)
        ? selected
        : res.accounts[0]?.accountId;
      if (next) await selectAccount(next);
    } catch (err: any) {
      toast(err?.message || 'We could not load your business account.', 'danger');
    } finally {
      setLoading(false);
    }
  };

  const selectAccount = async (accountId: string) => {
    setSelected(accountId);
    const account = accounts.find((a) => a.accountId === accountId);
    if (account) setForm({ ...account });
    try {
      const [c, m] = await Promise.all([
        api<any>(`/accounts/${encodeURIComponent(accountId)}/consolidation`),
        api<any[]>(`/accounts/${encodeURIComponent(accountId)}/members`),
      ]);
      setConsolidated(c);
      setMembers(m ?? []);
      setForm({ ...(c?.account || account || {}) });
    } catch (err: any) {
      toast(err?.message || 'We could not load the billing details.', 'danger');
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const totals = consolidated?.totals ?? {};
  const accountWorkspaces = useMemo(
    () => workspaces.filter((w) => !selected || w.accountId === selected),
    [workspaces, selected],
  );

  const save = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      await api(`/accounts/${encodeURIComponent(selected)}`, {
        method: 'PATCH',
        body: {
          name: form.name,
          billingEmail: form.billingEmail,
          billingContactName: form.billingContactName,
          billingContactPhone: form.billingContactPhone,
          billingAddress: form.billingAddress,
          gstin: form.gstin,
          currency: form.currency,
          billingCycle: form.billingCycle,
        },
      });
      toast('Billing details saved.', 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'We could not save the billing details.', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const backfill = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      const res = await api<any>(`/accounts/${encodeURIComponent(selected)}/backfill`, { method: 'POST' });
      toast(`Linked ${res.linkedTenants} workspace(s) and ${res.linkedMemberships} team member(s).`, 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'We could not link those workspaces.', 'danger');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto p-6">
      <PageHeader
        title="Business account"
        description="The details we put on your invoices and receipts, plus every workspace that belongs to this business."
        actions={
          <Button variant="secondary" onClick={() => void load()} loading={loading}>
            Refresh
          </Button>
        }
      />

      {accounts.length === 0 && !loading ? (
        <Card>
          <p className="text-sm text-ink-mute">We could not find a business account for this sign-in. Please contact support.</p>
        </Card>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            {accounts.map((account) => (
              <button
                key={account.accountId}
                onClick={() => void selectAccount(account.accountId)}
                className={`rounded-xl border px-4 py-2 text-xs font-bold transition ${
                  selected === account.accountId
                    ? 'border-brand-500 bg-brand-50 text-brand-700'
                    : 'border-line bg-white text-ink-soft hover:bg-slate-50'
                }`}
              >
                {account.name}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            {[
              ['Workspaces', totals.workspaces ?? 0],
              ['Vehicles', totals.vehicles ?? 0],
              ['Customers', totals.customers ?? 0],
              ['Bookings', totals.bookings ?? 0],
              ['Revenue', `₹${Number(totals.revenue ?? 0).toLocaleString('en-IN')}`],
            ].map(([label, value]) => (
              <Card key={String(label)}>
                <div className="text-[10px] font-bold uppercase tracking-wider text-ink-mute">{label}</div>
                <div className="mt-1 text-xl font-bold text-ink">{value}</div>
              </Card>
            ))}
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            <Card>
              <CardTitle>Billing details</CardTitle>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <Input
                  placeholder="Business name"
                  value={form.name || ''}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
                <Input
                  placeholder="Email for invoices"
                  value={form.billingEmail || ''}
                  onChange={(e) => setForm({ ...form, billingEmail: e.target.value })}
                />
                <Input
                  placeholder="Billing contact name"
                  value={form.billingContactName || ''}
                  onChange={(e) => setForm({ ...form, billingContactName: e.target.value })}
                />
                <Input
                  placeholder="Billing phone number"
                  value={form.billingContactPhone || ''}
                  onChange={(e) => setForm({ ...form, billingContactPhone: e.target.value })}
                />
                <Input
                  placeholder="GST number"
                  value={form.gstin || ''}
                  onChange={(e) => setForm({ ...form, gstin: e.target.value })}
                />
                <Select
                  value={form.currency || 'INR'}
                  onChange={(value) => setForm({ ...form, currency: value })}
                  options={[
                    { value: 'INR', label: 'Indian rupee (₹)' },
                    { value: 'USD', label: 'US dollar ($)' },
                    { value: 'AED', label: 'UAE dirham (د.إ)' },
                  ]}
                />
                <Select
                  value={form.billingCycle || 'monthly'}
                  onChange={(value) => setForm({ ...form, billingCycle: value })}
                  options={[
                    { value: 'monthly', label: 'Every month' },
                    { value: 'quarterly', label: 'Every quarter' },
                    { value: 'yearly', label: 'Every year' },
                    { value: 'custom', label: 'Agreed schedule' },
                  ]}
                />
                <Input
                  placeholder="Billing address"
                  value={form.billingAddress || ''}
                  onChange={(e) => setForm({ ...form, billingAddress: e.target.value })}
                />
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button onClick={() => void save()} loading={busy}>
                  Save billing details
                </Button>
                <Button variant="secondary" onClick={() => void backfill()} loading={busy}>
                  Link existing workspaces
                </Button>
              </div>
            </Card>

            <Card>
              <CardTitle>Workspaces in this business ({accountWorkspaces.length})</CardTitle>
              <ul className="mt-3 space-y-2">
                {accountWorkspaces.map((workspace) => (
                  <li key={workspace.companyId} className="rounded-lg border border-line p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-ink">{workspace.name}</span>
                      <Badge tone={workspace.status === 'active' ? 'ok' : 'neutral'}>
                        {workspace.status === 'active' ? 'Active' : 'Not active'}
                      </Badge>
                    </div>
                  </li>
                ))}
                {accountWorkspaces.length === 0 && (
                  <li className="text-sm text-ink-mute">
                    No workspaces are linked yet. Use “Link existing workspaces” to connect the ones that already belong to this business.
                  </li>
                )}
              </ul>
            </Card>
          </div>

          <Card>
            <CardTitle>People with access ({members.length})</CardTitle>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-line text-[10px] uppercase tracking-wide text-ink-mute">
                  <tr>
                    <th className="py-2 pr-4">Person</th>
                    <th className="py-2 pr-4">Workspace</th>
                    <th className="py-2 pr-4">Access level</th>
                    <th className="py-2 pr-4">Branches</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {members.map((m) => (
                    <tr key={`${m.companyId}:${m.userId}`}>
                      <td className="py-2 pr-4">
                        <div className="font-semibold text-ink">{m.user?.name || 'Team member'}</div>
                        <div className="text-[11px] text-ink-mute">{m.user?.email || '—'}</div>
                      </td>
                      <td className="py-2 pr-4 text-ink-soft">{m.workspaceName}</td>
                      <td className="py-2 pr-4">
                        <Badge tone={m.isOwner ? 'brand' : 'neutral'}>{m.isOwner ? 'Owner' : 'Team member'}</Badge>
                      </td>
                      <td className="py-2 pr-4 text-ink-soft">
                        {m.allBranches ? 'All branches' : `${(m.branchIds || []).length} branch(es)`}
                      </td>
                    </tr>
                  ))}
                  {members.length === 0 && (
                    <tr>
                      <td colSpan={4} className="py-8 text-center text-ink-mute">
                        No people are linked to this business yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
