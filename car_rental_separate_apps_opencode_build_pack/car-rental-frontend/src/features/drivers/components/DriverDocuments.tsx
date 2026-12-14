import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useCan } from '@/app/permissions';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { useToast } from '@/shared/components/feedback/Toast';
import type { Driver } from '@/features/drivers/types';

export function DriverDocuments({ driver }: { driver: Driver }) {
  const can = useCan();
  const toast = useToast();
  const qc = useQueryClient();
  const reviewStatus = driver.documentReviewStatus || 'approved';
  const canReview = can('drivers.manage');

  const review = async (status: 'approved' | 'rejected') => {
    try {
      await api(`/drivers/${encodeURIComponent(driver._id)}`, {
        method: 'PATCH',
        body: {
          documentReviewStatus: status,
          documentReviewNote:
            status === 'rejected' ? 'Re-upload a clear, valid document.' : 'Documents verified by operations.',
        },
      });
      toast(`Documents ${status}`, 'ok');
      await qc.invalidateQueries({ queryKey: ['drivers'] });
      await qc.invalidateQueries({ queryKey: ['driver', driver._id] });
    } catch (err: any) {
      toast(err?.message || 'Could not update document review', 'danger');
    }
  };

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CardTitle>Documents ({driver.documents.length})</CardTitle>
        <Badge tone={reviewStatus === 'approved' ? 'ok' : reviewStatus === 'rejected' ? 'danger' : 'warning'}>
          {reviewStatus === 'approved'
            ? 'Verified'
            : reviewStatus === 'rejected'
              ? 'Rejected'
              : 'Awaiting review'}
        </Badge>
      </div>
      {canReview && reviewStatus !== 'approved' && (
        <div className="mt-3 flex flex-wrap gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
          <Button size="sm" onClick={() => void review('approved')}>Approve documents</Button>
          <Button size="sm" variant="danger" onClick={() => void review('rejected')}>Reject</Button>
        </div>
      )}
      {driver.documentReviewNote && (
        <p className="mt-2 text-xs text-slate-500">{driver.documentReviewNote}</p>
      )}
      {driver.documents.length === 0 ? (
        <p className="mt-3 text-sm text-ink-mute">
          No documents on file. Licence {driver.licenseNumber ? `(${driver.licenseNumber})` : 'number'} is tracked in the overview.
        </p>
      ) : (
        <ul className="mt-3 space-y-2">
          {driver.documents.map((d, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2 rounded-md border border-line p-3 text-sm">
              <span className="font-semibold">{d.type ?? 'Document'}</span>
              {d.number && <span className="font-mono text-xs text-ink-soft">{d.number}</span>}
              <span className="ml-auto">
                <Badge tone="neutral">{d.expiry ? new Date(d.expiry).toLocaleDateString() : 'No expiry'}</Badge>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
