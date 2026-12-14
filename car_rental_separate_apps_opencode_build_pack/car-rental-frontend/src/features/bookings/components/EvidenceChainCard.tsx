import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';
import { fmtDateTime } from '@/lib/format';

type ChainEntry = {
  inspectionId?: string;
  type?: string;
  hash?: string;
  prevHash?: string;
  at?: string;
};

export function EvidenceChainCard({ bookingId }: { bookingId: string }) {
  const { data } = useQuery({
    queryKey: ['booking', bookingId, 'evidence-chain'],
    queryFn: () => api<any>(`/bookings/${bookingId}/evidence-chain`),
    enabled: Boolean(bookingId),
  });
  const entries: ChainEntry[] = Array.isArray(data?.entries) ? data.entries : [];
  if (!data || !entries.length) return null;

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CardTitle>Handover evidence chain</CardTitle>
        <Badge tone={data?.valid ? 'ok' : 'danger'}>
          {data?.valid ? 'Chain verified' : 'Chain broken'}
        </Badge>
      </div>
      <p className="text-[11px] text-ink-mute">
        Each handover event is hashed with the previous hash. Any edit to photos, odometer, signatures or damage breaks verification.
      </p>
      <ol className="space-y-2">
        {entries.map((entry, index) => (
          <li key={`${entry.hash || index}`} className="rounded-lg border border-line bg-surface-soft/60 p-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold capitalize text-ink">{String(entry.type || 'inspection').replace(/_/g, ' ')}</span>
              <span className="text-[10px] text-ink-mute">{entry.at ? fmtDateTime(entry.at) : '—'}</span>
            </div>
            <p className="mt-1 break-all font-mono text-[10px] text-ink-soft">
              #{index + 1} · {entry.hash?.slice(0, 24)}…
            </p>
          </li>
        ))}
      </ol>
    </Card>
  );
}
