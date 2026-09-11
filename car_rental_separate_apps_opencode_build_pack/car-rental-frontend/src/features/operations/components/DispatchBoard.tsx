import { useState, useMemo } from 'react';
import { DISPATCH_COLUMNS, type DispatchItem } from '@/features/operations/types';
import { DispatchColumn } from './DispatchColumn';
import { DispatchDossierModal } from './DispatchDossierModal';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { EmptyState } from '@/shared/components/feedback/EmptyState';
import { Input } from '@/shared/components/ui/Input';
import { Button } from '@/shared/components/ui/Button';

export function DispatchBoard({
  groups,
  loading,
  error,
  onRetry,
  onAssign,
  onRideOps,
}: {
  groups: Record<string, DispatchItem[]> | undefined;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  onAssign: (item: DispatchItem) => void;
  onRideOps: (item: DispatchItem) => void;
}) {
  const [dossierItem, setDossierItem] = useState<DispatchItem | null>(null);
  const [search, setSearch] = useState('');
  const [viewFilter, setViewFilter] = useState<'all' | 'active' | 'completed'>('all');

  // Filter items by search query across columns
  const filteredGroups = useMemo(() => {
    if (!groups) return undefined;
    const q = search.trim().toLowerCase();

    const result: Record<string, DispatchItem[]> = {};
    for (const col of DISPATCH_COLUMNS) {
      const list = groups[col.key] || [];
      if (!q) {
        result[col.key] = list;
      } else {
        result[col.key] = list.filter((item) => {
          const bNum = item.bookingNumber?.toLowerCase() || '';
          const cust = (item.customer?.name || item.customerName || '').toLowerCase();
          const phone = (item.customer?.phone || item.customerPhone || '').toLowerCase();
          const drv = (item.driver?.name || item.driverName || '').toLowerCase();
          const reg = (item.vehicle?.registrationNumber || item.vehicleReg || '').toLowerCase();
          const pick = (item.trip?.pickup || item.pickupLocation || '').toLowerCase();
          const drop = (item.trip?.drop || item.dropoffLocation || '').toLowerCase();
          return (
            bNum.includes(q) ||
            cust.includes(q) ||
            phone.includes(q) ||
            drv.includes(q) ||
            reg.includes(q) ||
            pick.includes(q) ||
            drop.includes(q)
          );
        });
      }
    }
    return result;
  }, [groups, search]);

  const displayedColumns = useMemo(() => {
    if (viewFilter === 'active') {
      return DISPATCH_COLUMNS.filter((c) => c.key !== 'completed');
    }
    if (viewFilter === 'completed') {
      return DISPATCH_COLUMNS.filter((c) => c.key === 'completed');
    }
    return DISPATCH_COLUMNS;
  }, [viewFilter]);

  if (loading) {
    return (
      <div className="flex gap-3 overflow-x-auto">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-64 w-72 shrink-0" />
        ))}
      </div>
    );
  }
  if (error) return <ErrorState error={error} onRetry={onRetry} />;

  const total = DISPATCH_COLUMNS.reduce((n, c) => n + (groups?.[c.key]?.length ?? 0), 0);
  if (total === 0) {
    return <EmptyState title="Board is clear" description="Confirmed and active bookings will queue here." />;
  }

  return (
    <div className="space-y-4">
      {/* Control bar: Search + Quick status filter tabs */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-white p-3.5 rounded-xl border border-line shadow-xs">
        <div className="relative flex-1 max-w-md">
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by Booking #, Customer, Driver, Reg No, or Route..."
            className="text-xs h-9"
          />
          {search && (
            <button
              onClick={() => setSearch('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-mute hover:text-ink text-xs font-bold"
            >
              ✕
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 self-end sm:self-center">
          <span className="text-xs text-ink-mute font-bold uppercase tracking-wider mr-1">View:</span>
          <Button
            variant={viewFilter === 'all' ? 'primary' : 'ghost'}
            size="sm"
            className="h-8 text-xs px-3"
            onClick={() => setViewFilter('all')}
          >
            All Columns ({total})
          </Button>
          <Button
            variant={viewFilter === 'active' ? 'primary' : 'ghost'}
            size="sm"
            className="h-8 text-xs px-3"
            onClick={() => setViewFilter('active')}
          >
            Active Pipeline ({total - (groups?.completed?.length ?? 0)})
          </Button>
          <Button
            variant={viewFilter === 'completed' ? 'primary' : 'ghost'}
            size="sm"
            className="h-8 text-xs px-3"
            onClick={() => setViewFilter('completed')}
          >
            Completed ({groups?.completed?.length ?? 0})
          </Button>
        </div>
      </div>

      {/* Columns Board */}
      <div className="flex gap-3 overflow-x-auto pb-4 snap-x" aria-live="polite">
        {displayedColumns.map((c) => (
          <DispatchColumn
            key={c.key}
            label={c.label}
            items={filteredGroups?.[c.key] ?? []}
            onAssign={onAssign}
            onRideOps={onRideOps}
            onSelectDossier={setDossierItem}
          />
        ))}
      </div>

      {/* Centralized Dispatch Dossier Modal */}
      <DispatchDossierModal
        item={dossierItem}
        onClose={() => setDossierItem(null)}
        onAssign={onAssign}
        onRideOps={onRideOps}
      />
    </div>
  );
}
