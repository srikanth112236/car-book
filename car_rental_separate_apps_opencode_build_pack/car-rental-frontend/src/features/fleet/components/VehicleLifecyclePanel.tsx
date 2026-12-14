import { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';
import { useBranchStore } from '@/app/branch-store';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Select } from '@/shared/components/ui/Select';
import { Input } from '@/shared/components/ui/Input';
import { useToast } from '@/shared/components/feedback/Toast';
import type { Vehicle } from '@/features/fleet/types';

export function VehicleLifecyclePanel({ vehicle, onSaved }: { vehicle: Vehicle; onSaved: () => void }) {
  const toast = useToast();
  const { branches } = useBranchStore();
  const [projectSites, setProjectSites] = useState<any[]>([]);
  const [branchId, setBranchId] = useState(vehicle.branchId || '');
  const [projectSiteId, setProjectSiteId] = useState(vehicle.projectSiteId || '');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void api<any[]>('/project-sites').then((rows) => setProjectSites(Array.isArray(rows) ? rows : [])).catch(() => setProjectSites([]));
  }, []);

  const transfer = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api(`/vehicles/${encodeURIComponent(vehicle._id)}/transfer`, {
        method: 'POST',
        body: {
          branchId: branchId || undefined,
          projectSiteId: projectSiteId || undefined,
          reason: reason.trim() || undefined,
        },
      });
      toast('Vehicle moved. The change is in its history.', 'ok');
      setReason('');
      onSaved();
    } catch (err: any) {
      toast(err?.message || 'Transfer failed', 'danger');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card className="space-y-3">
        <CardTitle>Move this vehicle</CardTitle>
        <p className="text-xs text-ink-mute">
          Send this vehicle to another branch or a customer site. A vehicle that is on a trip, booked, or in the workshop
          cannot be moved until that is finished.
        </p>
        <form onSubmit={transfer} className="space-y-3">
          <div>
            <label className="field-label">Destination branch</label>
            <Select
              value={branchId}
              onChange={setBranchId}
              options={branches.filter((branch) => branch.id !== 'all').map((branch) => ({ value: branch.id, label: branch.name }))}
              placeholder="Keep current branch"
            />
          </div>
          <div>
            <label className="field-label">Project site</label>
            <Select
              value={projectSiteId}
              onChange={setProjectSiteId}
              options={projectSites.map((site) => ({ value: site._id, label: site.name }))}
              placeholder="No project site"
            />
          </div>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason / transfer note" />
          <Button type="submit" loading={saving} className="font-bold">Move vehicle</Button>
        </form>
      </Card>

      <Card>
        <CardTitle>Where this vehicle has been ({vehicle.lifecycle?.length || 0})</CardTitle>
        <div className="mt-3 max-h-80 space-y-2 overflow-y-auto">
          {[...(vehicle.lifecycle || [])].reverse().map((entry, index) => {
            const branchName = (value?: string) => (value ? branches.find((b) => b.id === value)?.name || 'another branch' : '—');
            const siteName = (value?: string) =>
              value ? projectSites.find((s) => String(s._id) === String(value))?.name || 'another site' : '—';
            const actionLabel = ({ transfer: 'Moved to another branch', transferred: 'Moved to another branch', created: 'Added to the fleet', status_changed: 'Status changed' } as Record<string, string>)[String(entry.action)] ?? 'Vehicle updated';
            return (
              <div key={index} className="rounded-lg border border-line p-3 text-sm">
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="font-semibold text-ink">{actionLabel}</span>
                  <span className="text-xs text-ink-mute">{entry.at ? new Date(entry.at).toLocaleString() : '—'}</span>
                </div>
                {(entry.fromBranchId || entry.toBranchId) && (
                  <div className="mt-1 text-ink-soft">Branch: {branchName(entry.fromBranchId)} → {branchName(entry.toBranchId)}</div>
                )}
                {(entry.fromProjectSiteId || entry.toProjectSiteId) && (
                  <div className="text-ink-soft">Site: {siteName(entry.fromProjectSiteId)} → {siteName(entry.toProjectSiteId)}</div>
                )}
                {entry.reason && <div className="mt-1 text-xs text-ink-mute">Reason: {entry.reason}</div>}
              </div>
            );
          })}
          {(vehicle.lifecycle || []).length === 0 && <div className="text-xs text-ink-mute">No lifecycle events yet.</div>}
        </div>
      </Card>
    </div>
  );
}
