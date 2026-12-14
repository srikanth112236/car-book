import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { Card, CardTitle, CardDescription } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Badge } from '@/shared/components/ui/Badge';
import { useToast } from '@/shared/components/feedback/Toast';
import type { Driver } from '@/features/drivers/types';

export function DriverRosterRequests({ driver }: { driver: Driver }) {
  const toast = useToast();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ['driver', 'shift-requests', driver._id],
    queryFn: () =>
      api<{ success: boolean; data: any[] }>(
        `/drivers/shift-requests?driverId=${encodeURIComponent(driver._id)}`,
      ).catch(() => ({ success: false, data: [] })),
    refetchInterval: 30_000,
  });

  const decide = async (id: string, status: 'approved' | 'rejected') => {
    try {
      await api(`/drivers/shift-requests/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: { status },
      });
      toast(`Roster request ${status}`, 'ok');
      await qc.invalidateQueries({ queryKey: ['driver', 'shift-requests', driver._id] });
    } catch (err: any) {
      toast(err?.message || 'Could not update request', 'danger');
    }
  };

  const rows = data?.data || [];

  return (
    <Card className="space-y-3 p-4">
      <div>
        <CardTitle>Roster & requests</CardTitle>
        <CardDescription>
          Current shift: {driver.preferredShift || 'Not set'} · {driver.shiftStart || '—'}–{driver.shiftEnd || '—'}
          {' '}· Max {driver.maxDutyHours || 10}h continuous duty
        </CardDescription>
      </div>
      {isLoading ? (
        <p className="text-sm text-slate-500">Loading requests…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-slate-500">No leave or swap requests.</p>
      ) : (
        <div className="space-y-2">
          {rows.map((row) => (
            <div key={row._id} className="rounded-lg border border-slate-200 p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-bold capitalize">{row.type}</span>
                  <span className="ml-2 text-slate-500">
                    {new Date(row.fromDate).toLocaleDateString('en-IN')} –{' '}
                    {new Date(row.toDate).toLocaleDateString('en-IN')}
                  </span>
                  {row.targetDriver?.name && (
                    <span className="ml-2 text-slate-500">with {row.targetDriver.name}</span>
                  )}
                </div>
                <Badge tone={row.status === 'approved' ? 'ok' : row.status === 'rejected' ? 'danger' : 'warning'}>
                  {row.status}
                </Badge>
              </div>
              <p className="mt-1 text-slate-600">{row.reason}</p>
              {row.status === 'pending' && (
                <div className="mt-2 flex gap-2">
                  <Button size="sm" onClick={() => void decide(row._id, 'approved')}>Approve</Button>
                  <Button size="sm" variant="danger" onClick={() => void decide(row._id, 'rejected')}>Reject</Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
