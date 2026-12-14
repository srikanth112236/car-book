import { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Badge } from '@/shared/components/ui/Badge';
import { useToast } from '@/shared/components/feedback/Toast';

export function CataloguePage() {
  const toast = useToast();
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [includeInactive, setIncludeInactive] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      setItems((await api<any[]>(`/catalogue${includeInactive ? '?active=all' : ''}`)) ?? []);
    } catch (err: any) {
      toast(err?.message || 'Failed to load catalogue', 'danger');
    } finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, [includeInactive]);

  const rebuild = async () => {
    setBusy(true);
    try {
      await api('/catalogue/rebuild', { method: 'POST' });
      toast('Catalogue projection rebuilt', 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Failed to rebuild catalogue', 'danger');
    } finally { setBusy(false); }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto p-6">
      <PageHeader
        title="Unified Catalogue"
        description="Projection across SaaS plans, CaaS plans, public pricing, public CaaS, offers and promos."
        actions={
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2 text-xs font-semibold text-ink-mute">
              <input
                type="checkbox"
                checked={includeInactive}
                onChange={(e) => setIncludeInactive(e.target.checked)}
              />
              Include inactive
            </label>
            <Button loading={busy} onClick={() => void rebuild()}>Rebuild projection</Button>
          </div>
        }
      />
      <Card>
        <CardTitle>Items ({items.length})</CardTitle>
        {loading ? <p className="mt-3 text-sm text-ink-mute">Loading catalogue...</p> : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line text-[10px] uppercase text-ink-mute">
                <tr><th className="py-2 pr-3">Kind</th><th className="py-2 pr-3">Code</th><th className="py-2 pr-3">Name</th><th className="py-2 pr-3">Price</th><th className="py-2 pr-3">Company</th><th className="py-2">Active</th></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {items.map((item) => (
                  <tr key={item._id}>
                    <td className="py-2 pr-3"><Badge tone="neutral">{item.kind}</Badge></td>
                    <td className="py-2 pr-3 font-mono">{item.code}</td>
                    <td className="py-2 pr-3">{item.name}</td>
                    <td className="py-2 pr-3">₹{Number(item.priceINR || 0).toLocaleString()}</td>
                    <td className="py-2 pr-3 text-ink-mute">{item.companyId || 'platform'}</td>
                    <td className="py-2"><Badge tone={item.active ? 'ok' : 'danger'}>{item.active ? 'active' : 'inactive'}</Badge></td>
                  </tr>
                ))}
                {items.length === 0 && <tr><td colSpan={6} className="py-6 text-center text-ink-mute">No catalogue items.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
