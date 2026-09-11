import { Card } from '@/shared/components/ui/Card';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { inr } from '@/lib/format';

export function KpiCard({ label, value, hint, loading }: { label: string; value: string; hint?: string; loading?: boolean }) {
  if (loading) return <Skeleton className="h-28 w-full" />;
  return (
    <Card>
      <p className="text-sm font-medium text-ink-soft">{label}</p>
      <p className="mt-1 text-3xl font-bold tracking-tight text-ink">{value}</p>
      {hint && <p className="mt-1 text-xs text-ink-mute">{hint}</p>}
    </Card>
  );
}

export function KpiGrid({
  loading,
  kpis,
}: {
  loading: boolean;
  kpis: { label: string; value: string; hint?: string }[];
}) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4" role="list" aria-label="Key metrics">
      {kpis.map((k) => (
        <div key={k.label} role="listitem">
          <KpiCard label={k.label} value={k.value} hint={k.hint} loading={loading} />
        </div>
      ))}
    </div>
  );
}

export function money(n: number): string {
  return inr(n);
}
