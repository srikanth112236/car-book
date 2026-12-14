import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Badge } from '@/shared/components/ui/Badge';
import { useToast } from '@/shared/components/feedback/Toast';
import { api } from '@/lib/api-client';

interface ReviewRow {
  _id: string;
  rating: number;
  comment?: string;
  status: string;
  staffResponse?: string;
  bookingId: string;
  bookingNumber?: string | null;
  customerName?: string | null;
  customerNumber?: string | null;
  driverId?: string;
  driverDispute?: { status?: string; reason?: string };
  createdAt?: string;
}

const STATUS_TONE: Record<string, 'ok' | 'warn' | 'danger' | 'neutral'> = {
  published: 'ok',
  pending: 'warn',
  rejected: 'danger',
};

export function ReviewModerationPage() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState('');
  const [rating, setRating] = useState('');

  const reviews = useQuery({
    queryKey: ['reviews', status, rating],
    queryFn: () => {
      const params = new URLSearchParams();
      if (status) params.set('status', status);
      if (rating) params.set('rating', rating);
      return api<ReviewRow[]>(`/reviews${params.toString() ? `?${params.toString()}` : ''}`);
    },
  });

  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, any> }) =>
      api(`/reviews/${id}`, { method: 'PATCH', body }),
    onSuccess: () => {
      toast('Review updated', 'ok');
      void queryClient.invalidateQueries({ queryKey: ['reviews'] });
    },
    onError: (err: any) => toast(err?.message || 'Could not update the review', 'danger'),
  });

  const respond = (row: ReviewRow) => {
    const text = window.prompt('Staff response (visible to the customer)', row.staffResponse || '');
    if (text === null) return;
    update.mutate({ id: row._id, body: { staffResponse: text } });
  };

  const rows = reviews.data ?? [];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Review moderation"
        description="Publish or reject customer reviews, respond publicly and resolve driver disputes."
      />

      <Card className="p-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs font-bold text-slate-700">
            Status
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="mt-1 block h-10 rounded-lg border border-slate-200 px-3 text-sm font-normal"
            >
              <option value="">All</option>
              <option value="pending">Pending</option>
              <option value="published">Published</option>
              <option value="rejected">Rejected</option>
            </select>
          </label>
          <label className="text-xs font-bold text-slate-700">
            Rating
            <select
              value={rating}
              onChange={(e) => setRating(e.target.value)}
              className="mt-1 block h-10 rounded-lg border border-slate-200 px-3 text-sm font-normal"
            >
              <option value="">All</option>
              {[5, 4, 3, 2, 1].map((n) => (
                <option key={n} value={n}>{n} star</option>
              ))}
            </select>
          </label>
          <span className="text-xs text-slate-500">{rows.length} review(s)</span>
        </div>
      </Card>

      <Card>
        <CardTitle>Queue</CardTitle>
        {reviews.isLoading ? (
          <p className="mt-3 text-sm text-slate-500">Loading reviews…</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-xs">
              <thead className="border-b border-slate-200 text-[10px] uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-3">Customer</th>
                  <th className="py-2 pr-3">Rating</th>
                  <th className="py-2 pr-3">Comment</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Dispute</th>
                  <th className="py-2">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((row) => (
                  <tr key={row._id}>
                    <td className="py-3 pr-3">
                      <div className="font-bold text-slate-900">{row.customerName || 'Customer'}</div>
                      <div className="text-[11px] text-slate-500">{row.bookingNumber || row.bookingId}</div>
                    </td>
                    <td className="py-3 pr-3 font-bold">{row.rating} / 5</td>
                    <td className="max-w-[280px] py-3 pr-3 text-slate-600">
                      {row.comment || <span className="text-slate-400">No comment</span>}
                      {row.staffResponse && (
                        <div className="mt-1 rounded bg-slate-50 px-2 py-1 text-[11px]">
                          <strong>Staff:</strong> {row.staffResponse}
                        </div>
                      )}
                    </td>
                    <td className="py-3 pr-3">
                      <Badge tone={STATUS_TONE[row.status] ?? 'neutral'}>{row.status}</Badge>
                    </td>
                    <td className="py-3 pr-3">
                      {row.driverDispute?.status ? (
                        <Badge tone={row.driverDispute.status === 'open' ? 'warn' : 'ok'}>
                          {row.driverDispute.status}
                        </Badge>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="py-3">
                      <div className="flex flex-wrap gap-2">
                        {row.status !== 'published' && (
                          <Button size="sm" onClick={() => update.mutate({ id: row._id, body: { status: 'published' } })}>
                            Publish
                          </Button>
                        )}
                        {row.status !== 'rejected' && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => update.mutate({ id: row._id, body: { status: 'rejected' } })}
                          >
                            Reject
                          </Button>
                        )}
                        <Button size="sm" variant="secondary" onClick={() => respond(row)}>Respond</Button>
                        {row.driverDispute?.status === 'open' && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => update.mutate({ id: row._id, body: { disputeStatus: 'resolved' } })}
                          >
                            Resolve dispute
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr><td colSpan={6} className="py-8 text-center text-slate-500">No reviews in this filter.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
