import { useState, useMemo } from 'react';
import { useCan } from '@/app/permissions';
import { useDispatchBoard } from '@/features/drivers/hooks/useDrivers';
import { DispatchBoard } from '@/features/operations/components/DispatchBoard';
import { DriverAssignDrawer } from '@/features/operations/components/DriverAssignDrawer';
import { RideOpsDrawer } from '@/features/operations/components/RideOpsDrawer';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Badge } from '@/shared/components/ui/Badge';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import type { DispatchItem } from '@/features/operations/types';
import { useBranchStore } from '@/app/branch-store';

export function DispatchBoardPage() {
  const can = useCan();
  const [assignItem, setAssignItem] = useState<DispatchItem | null>(null);
  const [rideItem, setRideItem] = useState<DispatchItem | null>(null);
  const { activeBranchId, activeBranchName, activeCity } = useBranchStore();
  const { data, isLoading, error, refetch, dataUpdatedAt } = useDispatchBoard();

  const filteredGroups = useMemo(() => {
    if (!data?.data) return data?.data;
    if (activeBranchId === 'all') return data.data;

    const filterItems = (items: DispatchItem[] = []) =>
      items.filter((item: any) => {
        return (
          (item.branchId && item.branchId.toLowerCase() === activeBranchId.toLowerCase()) ||
          (item.hubLocation && item.hubLocation.toLowerCase().includes(activeCity.toLowerCase())) ||
          (item.city && item.city.toLowerCase() === activeCity.toLowerCase()) ||
          (item.pickupLocation && item.pickupLocation.toLowerCase().includes(activeCity.toLowerCase()))
        );
      });

    const columns = ['unassigned', 'assigned', 'accepted', 'arrived', 'started', 'in_progress', 'completed'];
    const res: Record<string, DispatchItem[]> = {};
    for (const c of columns) {
      res[c] = filterItems(data.data[c] || []);
    }
    return res;
  }, [data, activeBranchId, activeCity]);

  if (!can('bookings.view')) return <AccessDenied permission="bookings.view" />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Dispatch"
        description={`Live execution board — Active Hub: ${activeBranchName}`}
        actions={
          <div className="flex items-center gap-2">
            <span className="px-3 py-1 bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-xs rounded-full">
              📍 Hub: {activeBranchName}
            </span>
            <Badge tone="ok">
              Live · updated {new Date(dataUpdatedAt).toLocaleTimeString()}
            </Badge>
          </div>
        }
      />
      <DispatchBoard
        groups={filteredGroups}
        loading={isLoading}
        error={error}
        onRetry={() => void refetch()}
        onAssign={setAssignItem}
        onRideOps={setRideItem}
      />
      <DriverAssignDrawer item={assignItem} onClose={() => setAssignItem(null)} />
      <RideOpsDrawer item={rideItem} onClose={() => setRideItem(null)} />
    </div>
  );
}
