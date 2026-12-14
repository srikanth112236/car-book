import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Badge } from '@/shared/components/ui/Badge';
import { Drawer } from '@/shared/components/ui/Drawer';
import { useToast } from '@/shared/components/feedback/Toast';
import { useCan } from '@/app/permissions';
import { useBranchStore } from '@/app/branch-store';
import { inr } from '@/lib/format';
import {
  customerSuccessApi,
  type CustomerSuccessRow,
  type HealthBand,
  type LifecycleSegment,
} from '@/features/customers/api/customer-success.api';

const BAND_TONE: Record<string, 'ok' | 'warning' | 'danger' | 'neutral'> = {
  healthy: 'ok',
  watch: 'warning',
  'at-risk': 'danger',
  churned: 'neutral',
  unknown: 'neutral',
};

const CHURN_REASONS = [
  { value: 'price', label: 'Price' },
  { value: 'service', label: 'Service quality' },
  { value: 'availability', label: 'Availability' },
  { value: 'competitor', label: 'Competitor' },
  { value: 'no_need', label: 'No longer needs a car' },
  { value: 'payment_issue', label: 'Payment issue' },
  { value: 'other', label: 'Other' },
];

export function CustomerSuccessPage() {
  const toast = useToast();
  const can = useCan();
  const queryClient = useQueryClient();
  const { activeBranchId } = useBranchStore();
  const [page, setPage] = useState(1);
  const [band, setBand] = useState('');
  const [search, setSearch] = useState('');
  const [churnTarget, setChurnTarget] = useState<CustomerSuccessRow | null>(null);
  const [churnReason, setChurnReason] = useState('price');
  const [churnNote, setChurnNote] = useState('');
  const [campaignOpen, setCampaignOpen] = useState(false);
  const [campaign, setCampaign] = useState({
    segment: 'at-risk' as LifecycleSegment,
    title: 'We would love to have you back',
    subject: 'A special offer from our team',
    htmlContent: '<p>Hello {{customer_name}}, here is {{discount_value}} off your next trip with {{discount_code}}.</p>',
    discountCode: 'COMEBACK10',
    discountType: 'percentage' as 'percentage' | 'flat',
    discountValue: 10,
  });

  const branchId = activeBranchId && activeBranchId !== 'all' ? activeBranchId : undefined;
  const listQuery = useQuery({
    queryKey: ['customer-success', page, band, search, branchId],
    queryFn: () => customerSuccessApi.list({ page, band, reason: undefined, search, branchId }),
  });
  const summaryQuery = useQuery({
    queryKey: ['customer-success-summary'],
    queryFn: customerSuccessApi.summary,
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['customer-success'] });
    void queryClient.invalidateQueries({ queryKey: ['customer-success-summary'] });
  };

  const recompute = useMutation({
    mutationFn: customerSuccessApi.recompute,
    onSuccess: () => {
      toast('Health scores recomputed', 'ok');
      refresh();
    },
    onError: (err: any) => toast(err?.message || 'Could not recompute health', 'danger'),
  });

  const churn = useMutation({
    mutationFn: () => customerSuccessApi.churn(churnTarget!._id, churnReason, churnNote),
    onSuccess: () => {
      toast('Churn reason saved', 'ok');
      setChurnTarget(null);
      setChurnNote('');
      refresh();
    },
    onError: (err: any) => toast(err?.message || 'Could not save churn reason', 'danger'),
  });

  const clearChurn = useMutation({
    mutationFn: (id: string) => customerSuccessApi.clearChurn(id),
    onSuccess: () => {
      toast('Customer reactivated', 'ok');
      refresh();
    },
    onError: (err: any) => toast(err?.message || 'Could not clear churn', 'danger'),
  });

  const dispatch = useMutation({
    mutationFn: () => customerSuccessApi.campaign(campaign),
    onSuccess: (result: any) => {
      toast(`Campaign sent to ${result?.recipientCount ?? result?.audience ?? 0} customers`, 'ok');
      setCampaignOpen(false);
    },
    onError: (err: any) => toast(err?.message || 'Could not dispatch campaign', 'danger'),
  });

  const summary = summaryQuery.data;
  const rows = listQuery.data?.data ?? [];
  const meta = listQuery.data?.meta;
  const cards = useMemo(
    () => [
      { label: 'Healthy', value: summary?.healthy ?? 0, tone: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
      { label: 'Watch', value: summary?.watch ?? 0, tone: 'bg-amber-50 text-amber-800 border-amber-200' },
      { label: 'At risk', value: summary?.atRisk ?? 0, tone: 'bg-red-50 text-red-800 border-red-200' },
      { label: 'Churned', value: summary?.churned ?? 0, tone: 'bg-slate-50 text-slate-800 border-slate-200' },
    ],
    [summary],
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Customer success"
        description="Server-derived health bands, churn reasons and lifecycle campaigns."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              loading={recompute.isPending}
              onClick={() => recompute.mutate()}
            >
              Recompute now
            </Button>
            <Button
              disabled={!can('offers.manage')}
              onClick={() => setCampaignOpen(true)}
            >
              Lifecycle campaign
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {cards.map((card) => (
          <div key={card.label} className={`rounded-xl border p-4 ${card.tone}`}>
            <p className="text-[10px] font-extrabold uppercase tracking-wider">{card.label}</p>
            <p className="mt-1 text-2xl font-black">{card.value}</p>
          </div>
        ))}
      </div>

      <Card className="p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex flex-1 flex-col gap-3 sm:flex-row">
            <label className="flex-1 text-xs font-bold text-slate-700">
              Search
              <input
                type="search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Name, phone, email or customer number"
                className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm font-normal"
              />
            </label>
            <label className="text-xs font-bold text-slate-700">
              Band
              <select
                value={band}
                onChange={(e) => {
                  setBand(e.target.value);
                  setPage(1);
                }}
                className="mt-1 h-10 rounded-lg border border-slate-200 px-3 text-sm font-normal"
              >
                <option value="">All bands</option>
                <option value="healthy">Healthy</option>
                <option value="watch">Watch</option>
                <option value="at-risk">At risk</option>
                <option value="churned">Churned</option>
                <option value="unknown">Not scored</option>
              </select>
            </label>
          </div>
          <p className="text-xs text-slate-500">
            {summary?.total ?? 0} customers · {summary?.unknown ?? 0} not scored
          </p>
        </div>
      </Card>

      <Card>
        <CardTitle>Customer health queue ({meta?.total ?? 0})</CardTitle>
        {listQuery.isLoading ? (
          <p className="mt-3 text-sm text-slate-500">Loading customers…</p>
        ) : listQuery.error ? (
          <p className="mt-3 text-sm text-red-600">{(listQuery.error as any)?.message || 'Could not load customers'}</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-xs">
              <thead className="border-b border-slate-200 text-[10px] uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-3">Customer</th>
                  <th className="py-2 pr-3">Health</th>
                  <th className="py-2 pr-3">Last trip</th>
                  <th className="py-2 pr-3">Lifetime value</th>
                  <th className="py-2 pr-3">Churn</th>
                  <th className="py-2">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((row) => {
                  const bandValue: HealthBand = row.healthBand ?? 'unknown';
                  return (
                    <tr key={row._id}>
                      <td className="py-3 pr-3">
                        <div className="font-bold text-slate-900">{row.name}</div>
                        <div className="text-[11px] text-slate-500">
                          {row.customerNumber} · {row.phone || row.email || '—'}
                        </div>
                      </td>
                      <td className="py-3 pr-3">
                        <div className="flex items-center gap-2">
                          <Badge tone={BAND_TONE[bandValue] ?? 'neutral'}>{bandValue}</Badge>
                          <span className="font-mono font-bold text-slate-700">{row.healthScore ?? 0}</span>
                        </div>
                      </td>
                      <td className="py-3 pr-3 text-slate-600">
                        {row.lastCompletedAt ? new Date(row.lastCompletedAt).toLocaleDateString() : '—'}
                      </td>
                      <td className="py-3 pr-3 font-semibold">{inr(row.lifetimeValue ?? 0)}</td>
                      <td className="py-3 pr-3">
                        {row.churnReason ? (
                          <span className="font-semibold text-red-700">{row.churnReason}</span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3">
                        <div className="flex flex-wrap gap-2">
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={!can('customers.edit')}
                            onClick={() => {
                              setChurnTarget(row);
                              setChurnReason(row.churnReason || 'price');
                              setChurnNote(row.churnNote || '');
                            }}
                          >
                            {row.churnReason ? 'Edit churn' : 'Mark churned'}
                          </Button>
                          {row.churnReason && (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={!can('customers.edit')}
                              onClick={() => clearChurn.mutate(row._id)}
                            >
                              Reactivate
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      No customers in this band. Recompute health or adjust the filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
        {meta && meta.totalPages > 1 && (
          <div className="mt-4 flex items-center justify-between text-xs text-slate-600">
            <span>
              Page {meta.page} of {meta.totalPages}
            </span>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                Previous
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={page >= meta.totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        )}
      </Card>

      <Drawer
        open={Boolean(churnTarget)}
        onClose={() => setChurnTarget(null)}
        title={churnTarget ? `Churn: ${churnTarget.name}` : 'Churn reason'}
      >
        <div className="space-y-4">
          <label className="block text-xs font-bold text-slate-700">
            Primary reason
            <select
              value={churnReason}
              onChange={(e) => setChurnReason(e.target.value)}
              className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm font-normal"
            >
              {CHURN_REASONS.map((reason) => (
                <option key={reason.value} value={reason.value}>{reason.label}</option>
              ))}
            </select>
          </label>
          <label className="block text-xs font-bold text-slate-700">
            Note
            <textarea
              value={churnNote}
              onChange={(e) => setChurnNote(e.target.value)}
              rows={4}
              maxLength={500}
              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-normal"
              placeholder="What did the customer say?"
            />
          </label>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setChurnTarget(null)}>Cancel</Button>
            <Button loading={churn.isPending} onClick={() => churn.mutate()}>Save reason</Button>
          </div>
        </div>
      </Drawer>

      <Drawer open={campaignOpen} onClose={() => setCampaignOpen(false)} title="Lifecycle campaign">
        <div className="space-y-4">
          <label className="block text-xs font-bold text-slate-700">
            Segment
            <select
              value={campaign.segment}
              onChange={(e) => setCampaign({ ...campaign, segment: e.target.value as LifecycleSegment })}
              className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm font-normal"
            >
              <option value="at-risk">At risk</option>
              <option value="win-back">Win-back (churned / long inactive)</option>
              <option value="watch">Watch</option>
              <option value="healthy">Healthy</option>
            </select>
          </label>
          {(['title', 'subject', 'discountCode'] as const).map((field) => (
            <label key={field} className="block text-xs font-bold capitalize text-slate-700">
              {field === 'discountCode' ? 'Discount code' : field}
              <input
                value={campaign[field]}
                onChange={(e) => setCampaign({ ...campaign, [field]: field === 'discountCode' ? e.target.value.toUpperCase() : e.target.value })}
                className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm font-normal"
              />
            </label>
          ))}
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-bold text-slate-700">
              Discount type
              <select
                value={campaign.discountType}
                onChange={(e) => setCampaign({ ...campaign, discountType: e.target.value as 'percentage' | 'flat' })}
                className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm font-normal"
              >
                <option value="percentage">Percentage</option>
                <option value="flat">Flat ₹</option>
              </select>
            </label>
            <label className="block text-xs font-bold text-slate-700">
              Discount value
              <input
                type="number"
                min={0}
                value={campaign.discountValue}
                onChange={(e) => setCampaign({ ...campaign, discountValue: Number(e.target.value) })}
                className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm font-normal"
              />
            </label>
          </div>
          <label className="block text-xs font-bold text-slate-700">
            Email HTML
            <textarea
              value={campaign.htmlContent}
              onChange={(e) => setCampaign({ ...campaign, htmlContent: e.target.value })}
              rows={6}
              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs"
            />
          </label>
          <p className="text-[11px] text-slate-500">
            Customers who opted out of marketing email are suppressed by the notification service.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setCampaignOpen(false)}>Cancel</Button>
            <Button loading={dispatch.isPending} onClick={() => dispatch.mutate()}>Send campaign</Button>
          </div>
        </div>
      </Drawer>
    </div>
  );
}
