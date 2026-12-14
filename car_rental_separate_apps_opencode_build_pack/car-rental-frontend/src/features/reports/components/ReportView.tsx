import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useCan } from '@/app/permissions';
import { REPORTS, getCell, toCsv, MAX_CSV_ROWS, type ReportDef } from '@/features/reports/reports-config';
import { DataTable } from '@/shared/components/data/DataTable';
import { StatusBadge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { DatePicker } from '@/shared/components/ui/DatePicker';
import { useToast } from '@/shared/components/feedback/Toast';
import type { ColumnDef } from '@tanstack/react-table';
import { inr, fmtDate } from '@/lib/format';

function buildColumns(def: ReportDef): ColumnDef<unknown>[] {
  return def.columns.map((c) => ({
    header: c.label,
    accessorKey: c.key,
    cell: (info) => {
      const raw = (info.row.original as Record<string, unknown>)[c.key.split('.')[0]];
      if (c.money) return inr(Number(raw ?? 0));
      if (c.date) return fmtDate(String(raw ?? ''));
      return getCell(info.row.original, c.key);
    },
  }));
}

async function fetchAllPages(endpoint: string, params: URLSearchParams): Promise<unknown[]> {
  const out: unknown[] = [];
  let page = 1;
  for (;;) {
    const p = new URLSearchParams(params);
    p.set('page', String(page));
    p.set('limit', '200');
    const r = await api<{ success: boolean; data: unknown[]; meta?: { pages: number } }>(
      `${endpoint}?${p.toString()}`,
    );
    out.push(...(r.data ?? []));
    if (!r.meta || page >= (r.meta.pages ?? 1)) break;
    page += 1;
    if (page > 25) break;
  }
  return out;
}

import { useBranchStore } from '@/app/branch-store';
import { useMemo } from 'react';

export function ReportView({ reportKey }: { reportKey: string }) {
  const can = useCan();
  const toast = useToast();
  const { activeBranchId, activeBranchName, activeCity } = useBranchStore();
  const def = REPORTS.find((r) => r.key === reportKey);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [exporting, setExporting] = useState(false);

  const params = new URLSearchParams();
  // 'all' means every branch — never send it as a literal branch id.
  if (activeBranchId && activeBranchId !== 'all') params.set('branchId', activeBranchId);
  if (from) params.set('from', new Date(from).toISOString());
  if (to) params.set('to', new Date(to).toISOString());
  if (status) params.set('status', status);
  // Phase 5 harden: cap search at 100 chars (backend enforces the same).
  if (search) params.set('search', search.slice(0, 100));

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['report', reportKey, activeBranchId, from, to, status, search],
    queryFn: () => api<{ success: boolean; data: unknown; summary?: unknown }>(`${def!.endpoint}?${params.toString()}`),
    enabled: Boolean(def),
  });

  // fleet-utilization returns an object, not rows
  const rawRows = Array.isArray(data?.data) ? (data.data as unknown[]) : [];
  const rows = useMemo(() => {
    if (activeBranchId === 'all') return rawRows;
    return rawRows.filter((r: any) => {
      if (r.branchId) return r.branchId.toLowerCase() === activeBranchId.toLowerCase();
      if (activeCity) {
        if (r.city) return r.city.toLowerCase().includes(activeCity.toLowerCase());
        if (r.location) return r.location.toLowerCase().includes(activeCity.toLowerCase());
        if (r.hubLocation) return r.hubLocation.toLowerCase().includes(activeCity.toLowerCase());
      }
      return false;
    });
  }, [rawRows, activeBranchId, activeCity]);
  const summary = (data as { summary?: unknown } | undefined)?.summary;

  if (!def) return <p>Unknown report.</p>;

  const exportCsv = async () => {
    if (!can('reports.export')) {
      toast('Export needs the reports.export permission', 'danger');
      return;
    }
    setExporting(true);
    try {
      const all = await fetchAllPages(def.endpoint, params);
      // Phase 5 harden: cap at 5000 rows; toCsv also sanitizes formula prefixes.
      const capped = all.slice(0, MAX_CSV_ROWS);
      const csv = toCsv(def.columns, capped);
      const blob = new Blob([csv], { type: 'text/csv' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${def.key}-report.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      // Phase 5 harden: revoke the object URL after download starts.
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      toast(`Exported ${capped.length} rows${all.length > capped.length ? ` (capped at ${MAX_CSV_ROWS})` : ''}`, 'ok');
    } catch {
      toast('Export failed', 'danger');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-end gap-3 p-4">
        {def.filters.includes('dates') && (
          <>
            <div>
              <label htmlFor={`rep-from-${def.key}`} className="field-label">From</label>
              <DatePicker id={`rep-from-${def.key}`} value={from} onChange={setFrom} />
            </div>
            <div>
              <label htmlFor={`rep-to-${def.key}`} className="field-label">To</label>
              <DatePicker id={`rep-to-${def.key}`} value={to} onChange={setTo} />
            </div>
          </>
        )}
        {def.filters.includes('status') && def.statusOptions && (
          <div className="min-w-44">
            <label htmlFor={`rep-status-${def.key}`} className="field-label">Status</label>
            <Select
              id={`rep-status-${def.key}`}
              placeholder="All"
              value={status}
              options={def.statusOptions.map((s) => ({ value: s, label: s }))}
              onChange={setStatus}
            />
          </div>
        )}
        {def.filters.includes('search') && (
          <div className="min-w-52 flex-1">
            <label htmlFor={`rep-search-${def.key}`} className="field-label">Search</label>
            <Input
              id={`rep-search-${def.key}`}
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Name, phone…"
            />
          </div>
        )}
        <Button variant="secondary" disabled={exporting} onClick={() => void exportCsv()}>
          {exporting ? 'Exporting…' : 'Export CSV'}
        </Button>
        <span className="text-[11px] text-ink-mute">Phones, emails and identity numbers are masked in exports.</span>
      </div>
      {def.key === 'fleet-utilization' ? (
        <FleetUtilizationBlock data={(data?.data ?? {}) as Record<string, unknown>} loading={isLoading} />
      ) : (
        <DataTable
          columns={buildColumns(def)}
          data={rows}
          loading={isLoading}
          error={error}
          onRetry={() => void refetch()}
          emptyTitle="No rows"
          emptyDescription="Real operational data only — adjust filters or dates."
        />
      )}
      <SummaryBlock reportKey={def.key} data={data?.data} summary={summary} />
    </div>
  );
}

function StatCard({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="card p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-ink-mute">{label}</p>
      <p className="mt-1 text-2xl font-black text-ink">{value}</p>
      {sub && <p className="mt-0.5 text-xs text-ink-soft">{sub}</p>}
    </div>
  );
}

/** Clean stat cards per report — never raw JSON. */
function SummaryBlock({ reportKey, data, summary }: { reportKey: string; data: unknown; summary: unknown }) {
  if (reportKey === 'revenue' && summary && typeof summary === 'object') {
    const s = summary as { total?: number; count?: number };
    return (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <StatCard label="Collected" value={inr(Number(s.total ?? 0))} sub="Paid + partially refunded, net" />
        <StatCard label="Payments" value={String(s.count ?? 0)} sub="In the selected window" />
      </div>
    );
  }
  if (reportKey === 'lead-conversion' && summary && typeof summary === 'object') {
    const s = summary as { total?: number; converted?: number; rate?: number };
    const stages = (Array.isArray(data) ? data : []) as { _id?: string; count?: number }[];
    const max = Math.max(1, ...stages.map((r) => Number(r.count ?? 0)));
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <StatCard label="Leads" value={String(s.total ?? 0)} />
          <StatCard label="Converted" value={String(s.converted ?? 0)} />
          <StatCard label="Conversion rate" value={`${Math.round(Number(s.rate ?? 0) * 100)}%`} />
        </div>
        {stages.length > 0 && (
          <div className="card space-y-2 p-4">
            {stages.map((r) => (
              <div key={String(r._id ?? '?')} className="flex items-center gap-3 text-sm">
                <span className="w-32 shrink-0 font-semibold text-ink">{String(r._id ?? '—')}</span>
                <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-line">
                  <div className="h-full rounded-full bg-brand-600" style={{ width: `${Math.min(100, Math.round((Number(r.count ?? 0) / max) * 100))}%` }} />
                </div>
                <span className="w-10 shrink-0 text-right font-bold text-ink">{Number(r.count ?? 0)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }
  if (reportKey === 'branch-pnl' && summary && typeof summary === 'object') {
    const s = summary as any;
    return (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
        <StatCard label="Revenue" value={inr(Number(s.revenue ?? 0))} sub={`${s.branches ?? 0} branches`} />
        <StatCard label="Operating cost" value={inr(Number(s.operatingExpenses ?? 0))} />
        <StatCard label="Asset cost" value={inr(Number(s.assetCost ?? 0))} />
        <StatCard label="Net profit" value={inr(Number(s.netProfit ?? 0))} sub={s.marginPct != null ? `${s.marginPct}% margin` : undefined} />
      </div>
    );
  }
  if (reportKey === 'compliance-expiry' && summary && typeof summary === 'object') {
    const s = summary as any;
    return (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard label="Blocked" value={String(s.blocked ?? 0)} sub="Dispatch must not proceed" />
        <StatCard label="Expiring" value={String(s.expiring ?? 0)} sub="Within 30 days" />
        <StatCard label="Clear" value={String(s.ok ?? 0)} sub={`${s.vehicles ?? 0} assets in scope`} />
      </div>
    );
  }
  if (reportKey === 'fuel-efficiency' && summary && typeof summary === 'object') {
    const s = summary as any;
    return (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard label="Average efficiency" value={s.avgKmPerLitre != null ? `${s.avgKmPerLitre} km/l` : '—'} />
        <StatCard label="Litres" value={Number(s.litres ?? 0).toLocaleString()} />
        <StatCard label="Fuel spend" value={inr(Number(s.amount ?? 0))} />
      </div>
    );
  }
  if (reportKey === 'maintenance-cost' && summary && typeof summary === 'object') {
    const s = summary as any;
    return (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
        <StatCard label="Work orders" value={String(s.workOrders ?? 0)} />
        <StatCard label="Servicing" value={inr(Number(s.maintenance ?? 0))} />
        <StatCard label="Fuel" value={inr(Number(s.fuel ?? 0))} />
        <StatCard label="Total operating" value={inr(Number(s.totalOperating ?? 0))} />
      </div>
    );
  }
  return null;
}

function FleetUtilizationBlock({ data, loading }: { data: Record<string, unknown>; loading: boolean }) {
  if (loading) return <p className="text-sm text-ink-mute">Loading…</p>;
  const byStatus = (data.byStatus ?? {}) as Record<string, number>;
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
      <div className="card p-4">
        <p className="text-sm text-ink-soft">Fleet size</p>
        <p className="text-3xl font-bold">{String(data.total ?? 0)}</p>
      </div>
      <div className="card p-4">
        <p className="text-sm text-ink-soft">Active bookings</p>
        <p className="text-3xl font-bold">{String(data.activeBookings ?? 0)}</p>
      </div>
      <div className="card p-4">
        <p className="text-sm text-ink-soft">By status</p>
        <ul className="mt-2 space-y-1.5 text-sm">
          {Object.entries(byStatus).map(([k, v]) => (
            <li key={k} className="flex items-center justify-between gap-2">
              <StatusBadge status={k} />
              <strong>{v}</strong>
            </li>
          ))}
          {Object.keys(byStatus).length === 0 && (
            <li className="text-ink-mute">No vehicles in scope.</li>
          )}
        </ul>
      </div>
    </div>
  );
}
