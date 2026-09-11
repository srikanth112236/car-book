import { DispatchCard } from './DispatchCard';
import { Badge } from '@/shared/components/ui/Badge';
import type { DispatchItem } from '@/features/operations/types';

export function DispatchColumn({
  label,
  items,
  onAssign,
  onRideOps,
  onSelectDossier,
}: {
  label: string;
  items: DispatchItem[];
  onAssign: (item: DispatchItem) => void;
  onRideOps: (item: DispatchItem) => void;
  onSelectDossier?: (item: DispatchItem) => void;
}) {
  return (
    <section aria-label={`${label} column`} className="w-72 shrink-0 snap-start rounded-xl border border-line bg-[#eef2f1] p-2">
      <header className="flex items-center justify-between px-2 py-2">
        <h2 className="text-sm font-bold text-ink">{label}</h2>
        <Badge tone="neutral">{items.length}</Badge>
      </header>
      <div className="max-h-[65vh] space-y-2 overflow-y-auto p-1">
        {items.map((item) => (
          <DispatchCard
            key={item._id}
            item={item}
            onAssign={onAssign}
            onRideOps={onRideOps}
            onSelectDossier={onSelectDossier}
          />
        ))}
        {items.length === 0 && <p className="px-2 py-4 text-center text-xs text-ink-mute">Empty</p>}
      </div>
    </section>
  );
}
