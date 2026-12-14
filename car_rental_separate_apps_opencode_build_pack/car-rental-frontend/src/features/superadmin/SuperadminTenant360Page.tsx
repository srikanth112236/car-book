import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { api } from '@/lib/api-client';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { useToast } from '@/shared/components/feedback/Toast';

export function SuperadminTenant360Page() {
  const { id } = useParams<{ id: string }>();
  const toast = useToast();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      setData(await api<any>(`/superadmin/tenants/${encodeURIComponent(id || '')}/360`));
    } catch (err: any) {
      toast(err?.message || 'Failed to load tenant 360', 'danger');
    } finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, [id]);

  if (loading) return <div className="p-6 text-sm text-ink-mute">Loading tenant 360…</div>;
  if (!data) return <div className="p-6 text-sm text-ink-mute">Tenant not found.</div>;

  return (
    <div className="space-y-6 max-w-7xl mx-auto p-6">
      <PageHeader
        title={`Tenant 360 — ${data.tenant?.name || id}`}
        description={`${data.tenant?.companyId || ''} · ${data.tenant?.adminEmail || ''}`}
        actions={<Button variant="secondary" onClick={() => void load()}>Refresh</Button>}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {[
          ['Branches', data.counts?.branches],
          ['Vehicles', data.counts?.vehicles],
          ['Bookings', data.counts?.bookings],
          ['Customers', data.counts?.customers],
          ['Active users', data.counts?.activeUsers],
        ].map(([label, value]) => (
          <Card key={String(label)}>
            <div className="text-[10px] font-bold uppercase tracking-wider text-ink-mute">{label}</div>
            <div className="mt-1 text-xl font-bold text-ink">{value ?? 0}</div>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardTitle>Plan & entitlements</CardTitle>
          <div className="mt-3 text-sm">
            <div className="font-bold">{data.plan?.name || 'No plan'}</div>
            <div className="text-ink-mute">{data.plan?.code || '—'} · {data.tenant?.status}</div>
          </div>
          <div className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
            {Object.entries(data.limits || {}).slice(0, 10).map(([key, limit]: any) => (
              <div key={key} className="flex justify-between rounded border border-line p-2">
                <span>{key}</span>
                <span className="font-mono">{limit} / used {data.usage?.[key] ?? 0}</span>
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <CardTitle>Workspace memberships ({data.memberships?.length || 0})</CardTitle>
          <ul className="mt-3 space-y-2 text-xs">
            {(data.memberships || []).map((m: any) => (
              <li key={m._id} className="rounded border border-line p-2">
                <div className="font-mono">{m.userId}</div>
                <div className="text-ink-mute">Roles: {(m.roleIds || []).join(', ') || '—'} · {m.allBranches ? 'all branches' : `${(m.branchIds || []).length} branch(es)`}</div>
              </li>
            ))}
            {(data.memberships || []).length === 0 && <li className="text-ink-mute">No membership rows.</li>}
          </ul>
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardTitle>Recent support tickets</CardTitle>
          <ul className="mt-3 space-y-2 text-xs">
            {(data.tickets || []).map((t: any) => (
              <li key={t._id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-line p-2">
                <span className="font-mono">{t.ticketNumber || t.ticketId}</span>
                <span>{t.subject}</span>
                <Badge tone={t.status === 'resolved' ? 'ok' : 'warn'}>{t.status}</Badge>
              </li>
            ))}
            {(data.tickets || []).length === 0 && <li className="text-ink-mute">No tickets.</li>}
          </ul>
        </Card>

        <Card>
          <CardTitle>Contracts & recent SaaS payments</CardTitle>
          <ul className="mt-3 space-y-2 text-xs">
            {(data.contracts || []).map((c: any) => (
              <li key={c._id} className="rounded border border-line p-2">
                <div className="font-semibold">{c.contractNumber} · {c.status}</div>
                <div className="text-ink-mute">Ends {c.endDate ? new Date(c.endDate).toLocaleDateString() : '—'}</div>
              </li>
            ))}
            {(data.saasPayments || []).map((p: any) => (
              <li key={p._id} className="rounded border border-line p-2">
                <div className="font-semibold">₹{Number(p.amountINR || 0).toLocaleString()} · {p.status}</div>
                <div className="text-ink-mute">{p.paymentType || 'subscription'} · {p.createdAt ? new Date(p.createdAt).toLocaleDateString() : ''}</div>
              </li>
            ))}
            {(data.contracts || []).length === 0 && (data.saasPayments || []).length === 0 && <li className="text-ink-mute">No contracts or payments.</li>}
          </ul>
        </Card>
      </div>

      <Card>
        <CardTitle>Recent login audit</CardTitle>
        <ul className="mt-3 space-y-2 text-xs">
          {(data.audits || []).map((a: any) => (
            <li key={a._id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-line p-2">
              <span>{a.email}</span>
              <span className="text-ink-mute">{a.reason || a.userAgent || 'login'}</span>
              <span>{a.createdAt ? new Date(a.createdAt).toLocaleString() : ''}</span>
            </li>
          ))}
          {(data.audits || []).length === 0 && <li className="text-ink-mute">No audit events.</li>}
        </ul>
      </Card>

      <Link to="/superadmin/tenants" className="inline-block text-xs font-bold text-brand-700">← Back to tenants</Link>
    </div>
  );
}
