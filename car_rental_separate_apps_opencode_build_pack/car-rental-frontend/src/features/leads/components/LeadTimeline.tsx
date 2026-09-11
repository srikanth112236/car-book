import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';
import type { LeadTimelineEntry } from '@/features/leads/types';

const TYPE_TONE: Record<string, 'brand' | 'ok' | 'warn' | 'danger' | 'info' | 'neutral'> = {
  created: 'info',
  assigned: 'brand',
  contacted: 'ok',
  note: 'neutral',
  quote: 'warn',
  status_changed: 'warn',
  followup: 'info',
  booking_created: 'ok',
};

export function LeadTimeline({ entries }: { entries: LeadTimelineEntry[] }) {
  return (
    <Card>
      <CardTitle>Timeline</CardTitle>
      {entries.length === 0 ? (
        <p className="mt-3 text-sm text-ink-mute">No activity yet.</p>
      ) : (
        <ol className="mt-4 space-y-0">
          {entries.map((e) => (
            <li key={e._id} className="relative border-l-2 border-line pb-5 pl-4 last:pb-0">
              <span aria-hidden="true" className="absolute -left-[7px] top-1 h-3 w-3 rounded-full bg-brand-500" />
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={TYPE_TONE[e.type] ?? 'neutral'}>{e.type.replace(/_/g, ' ')}</Badge>
                <time className="text-xs text-ink-mute">{new Date(e.createdAt).toLocaleString()}</time>
              </div>
              {e.message && <p className="mt-1 text-sm text-ink">{e.message}</p>}
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}
