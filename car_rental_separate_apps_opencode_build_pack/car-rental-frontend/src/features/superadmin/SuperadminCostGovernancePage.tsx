import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Badge } from '@/shared/components/ui/Badge';
import { useToast } from '@/shared/components/feedback/Toast';
import { api } from '@/lib/api-client';
import { inr } from '@/lib/format';

interface CostRow {
  tenantId: string;
  companyId: string;
  name: string;
  status: string;
  plan: string | null;
  costTags: string[];
  costCenter: string | null;
  budgetMonthlyINR: number;
  budgetAlertPercent: number;
  bookings: number;
  customers: number;
  vehicles: number;
  staff: number;
  storageBytes: number;
  estimatedCostINR: number;
  alerts: string[];
}

export function SuperadminCostGovernancePage() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const costs = useQuery({
    queryKey: ['cost-governance'],
    queryFn: () =>
      api<{ totals: any; tenants: CostRow[]; generatedAt: string }>('/superadmin/cost-governance'),
  });

  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, any> }) =>
      api(`/superadmin/tenants/${id}/cost-governance`, { method: 'PATCH', body }),
    onSuccess: () => {
      toast('Cost governance updated', 'ok');
      void queryClient.invalidateQueries({ queryKey: ['cost-governance'] });
    },
    onError: (err: any) => toast(err?.message || 'Could not update cost governance', 'danger'),
  });

  const edit = (row: CostRow, field: 'budgetMonthlyINR' | 'costTags' | 'costCenter') => {
    if (field === 'costTags') {
      const value = window.prompt('Cost tags (comma separated)', row.costTags.join(', '));
      if (value === null) return;
      update.mutate({
        id: row.tenantId,
        body: { costTags: value.split(',').map((tag) => tag.trim()).filter(Boolean) },
      });
      return;
    }
    const value = window.prompt(
      field === 'budgetMonthlyINR' ? 'Monthly budget (INR)' : 'Cost centre',
      String(field === 'budgetMonthlyINR' ? row.budgetMonthlyINR : row.costCenter || ''),
    );
    if (value === null) return;
    update.mutate({
      id: row.tenantId,
      body: { [field]: field === 'budgetMonthlyINR' ? Number(value) || 0 : value },
    });
  };

  const rows = costs.data?.tenants ?? [];
  const totals = costs.data?.totals;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Cost governance"
        description="Per-tenant cost tags, budgets, usage metering and anomaly alerts."
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: 'Tenants', value: totals?.tenants ?? 0 },
          { label: 'Estimated monthly', value: inr(totals?.estimatedCostINR ?? 0) },
          { label: 'Budgeted', value: inr(totals?.budgetINR ?? 0) },
          { label: 'Active alerts', value: totals?.alerts ?? 0 },
        ].map((card) => (
          <div key={card.label} className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">{card.label}</p>
            <p className="mt-1 text-xl font-black text-slate-900">{card.value}</p>
          </div>
        ))}
      </div>

      <Card>
        <CardTitle>Tenant usage</CardTitle>
        {costs.isLoading ? (
          <p className="mt-3 text-sm text-slate-500">Loading cost governance…</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[1100px] text-left text-xs">
              <thead className="border-b border-slate-200 text-[10px] uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-3">Tenant</th>
                  <th className="py-2 pr-3">Plan</th>
                  <th className="py-2 pr-3">MTD bookings</th>
                  <th className="py-2 pr-3">Storage</th>
                  <th className="py-2 pr-3">Est. cost</th>
                  <th className="py-2 pr-3">Budget</th>
                  <th className="py-2 pr-3">Tags</th>
                  <th className="py-2">Alerts</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((row) => (
                  <tr key={row.tenantId}>
                    <td className="py-3 pr-3">
                      <div className="font-bold text-slate-900">{row.name}</div>
                      <div className="text-[11px] text-slate-500">{row.companyId}</div>
                    </td>
                    <td className="py-3 pr-3">{row.plan || '—'}</td>
                    <td className="py-3 pr-3">{row.bookings} <span className="text-slate-400">/ {row.customers} customers</span></td>
                    <td className="py-3 pr-3">{Math.round(row.storageBytes / 1024 / 1024)} MB</td>
                    <td className="py-3 pr-3 font-semibold">{inr(row.estimatedCostINR)}</td>
                    <td className="py-3 pr-3">
                      <button className="font-semibold text-brand-700 hover:underline" onClick={() => edit(row, 'budgetMonthlyINR')}>
                        {row.budgetMonthlyINR ? inr(row.budgetMonthlyINR) : 'Set budget'}
                      </button>
                    </td>
                    <td className="py-3 pr-3">
                      <button className="text-left text-brand-700 hover:underline" onClick={() => edit(row, 'costTags')}>
                        {row.costTags.length ? row.costTags.join(', ') : 'Add tags'}
                      </button>
                    </td>
                    <td className="py-3">
                      <div className="flex flex-wrap gap-1">
                        {row.alerts.length === 0 && <span className="text-slate-400">None</span>}
                        {row.alerts.map((alert) => (
                          <Badge key={alert} tone={alert === 'over_budget' ? 'danger' : 'warn'}>
                            {alert.replace(/_/g, ' ')}
                          </Badge>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr><td colSpan={8} className="py-8 text-center text-slate-500">No tenants yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
