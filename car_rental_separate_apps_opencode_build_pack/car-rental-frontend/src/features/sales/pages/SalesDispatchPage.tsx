import { useState, useMemo } from 'react';
import { useDispatchBoard } from '@/features/drivers/hooks/useDrivers';
import { Card } from '@/shared/components/ui/Card';
import { Badge, StatusBadge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Icon } from '@/shared/components/ui/Icon';
import { Modal } from '@/shared/components/ui/Modal';
import type { DispatchItem } from '@/features/operations/types';

const DISPATCH_SECTIONS = [
  { key: 'unassigned', label: 'Queued / Unassigned', color: 'border-t-amber-500', badgeTone: 'warn' },
  { key: 'assigned', label: 'Assigned to Chauffeur', color: 'border-t-blue-500', badgeTone: 'info' },
  { key: 'inTransit', label: 'In Transit / On Road', color: 'border-t-purple-500', badgeTone: 'brand' },
  { key: 'completed', label: 'Completed Deliveries', color: 'border-t-emerald-500', badgeTone: 'ok' },
] as const;

export function SalesDispatchPage() {
  const [selectedItem, setSelectedItem] = useState<DispatchItem | null>(null);
  const [search, setSearch] = useState('');
  const { data, isLoading, refetch, dataUpdatedAt } = useDispatchBoard();

  const groups = data?.data;

  // Filter items
  const filterList = (items: DispatchItem[] = []) => {
    if (!search.trim()) return items;
    const q = search.toLowerCase();
    return items.filter(
      (item) =>
        item.bookingNumber?.toLowerCase().includes(q) ||
        item.customerName?.toLowerCase().includes(q) ||
        item.vehicleReg?.toLowerCase().includes(q) ||
        item.driverName?.toLowerCase().includes(q)
    );
  };

  const totalDispatches = useMemo(() => {
    if (!groups) return 0;
    return (
      (groups.unassigned?.length || 0) +
      (groups.assigned?.length || 0) +
      (groups.inTransit?.length || 0) +
      (groups.completed?.length || 0)
    );
  }, [groups]);

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-ink">Live Fleet Dispatch Board</h1>
            <Badge tone="info">Read Only Monitor</Badge>
          </div>
          <p className="text-sm text-ink-mute mt-1">
            Real-time operations monitor for live vehicle departures, chauffeur assignments, and ongoing transit rides.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone="ok">
            Updated {dataUpdatedAt ? new Date(dataUpdatedAt).toLocaleTimeString() : 'now'}
          </Badge>
          <Button variant="secondary" size="sm" onClick={() => refetch()}>
            <Icon name="refresh" className="mr-1.5 h-4 w-4" />
            Refresh
          </Button>
        </div>
      </div>

      {/* Filter toolbar */}
      <Card className="p-4">
        <div className="flex flex-col sm:flex-row justify-between items-center gap-3">
          <div className="relative w-full sm:w-96">
            <Icon name="search" className="absolute left-3 top-2.5 h-4 w-4 text-ink-mute" />
            <input
              type="text"
              placeholder="Search by booking #, client, driver, vehicle plate..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-2 text-xs rounded-lg border border-line bg-surface text-ink placeholder:text-ink-mute focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>

          <div className="text-xs text-ink-mute font-medium">
            Active Trips Monitored: <span className="font-bold text-ink">{totalDispatches}</span>
          </div>
        </div>
      </Card>

      {/* Columns Board */}
      {isLoading ? (
        <div className="p-12 text-center text-sm text-ink-mute">Loading dispatch stream...</div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 items-start">
          {DISPATCH_SECTIONS.map((sec) => {
            const rawItems = groups ? (groups as any)[sec.key] || [] : [];
            const items = filterList(rawItems);

            return (
              <div
                key={sec.key}
                className={`flex flex-col rounded-xl bg-slate-50 border border-line shadow-xs overflow-hidden border-t-4 ${sec.color}`}
              >
                {/* Header */}
                <div className="p-3 bg-white border-b border-line flex items-center justify-between">
                  <span className="font-bold text-xs text-ink">{sec.label}</span>
                  <span className="text-xs font-bold rounded-full bg-slate-100 text-slate-700 px-2 py-0.5">
                    {items.length}
                  </span>
                </div>

                {/* Items */}
                <div className="p-2.5 space-y-2.5 min-h-[420px] max-h-[75vh] overflow-y-auto custom-scrollbar">
                  {items.length === 0 ? (
                    <div className="py-8 text-center text-xs text-ink-mute italic">
                      No rides in this queue
                    </div>
                  ) : (
                    items.map((item: DispatchItem) => (
                      <div
                        key={item._id}
                        onClick={() => setSelectedItem(item)}
                        className="p-3 bg-white rounded-lg border border-line/80 shadow-xs hover:border-brand-500 hover:shadow-md cursor-pointer transition-all flex flex-col gap-2"
                      >
                        <div className="flex items-start justify-between">
                          <span className="font-bold text-xs text-ink">{item.bookingNumber}</span>
                          <StatusBadge status={item.status} />
                        </div>

                        <div className="text-xs font-semibold text-slate-800">
                          {item.customerName || 'Direct Customer'}
                        </div>

                        <div className="text-[11px] text-ink-mute flex flex-col gap-0.5">
                          {item.vehicleReg && (
                            <span className="font-mono text-ink font-semibold">
                              🚗 {item.vehicleReg}
                            </span>
                          )}
                          {item.driverName && <span>👤 Chauffeur: {item.driverName}</span>}
                          {item.scheduledAt && (
                            <span className="text-brand-700 font-medium">
                              ⏰ {new Date(item.scheduledAt).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })}
                            </span>
                          )}
                          {item.pickupLocation && (
                            <span className="truncate">📍 {item.pickupLocation}</span>
                          )}
                        </div>

                        <div className="pt-2 border-t border-line/60 flex items-center justify-between text-[11px]">
                          <span className="text-ink-mute text-[10px]">Click to inspect</span>
                          <span className="text-brand-600 hover:underline">Details →</span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Read-Only Dispatch Dossier Modal */}
      {selectedItem && (
        <Modal
          open={!!selectedItem}
          onClose={() => setSelectedItem(null)}
          title={`Dispatch Dossier: ${selectedItem.bookingNumber}`}
        >
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b pb-3">
              <div>
                <h4 className="font-bold text-base text-ink">{selectedItem.bookingNumber}</h4>
                <p className="text-xs text-ink-mute">
                  Scheduled Pickup: {selectedItem.scheduledAt ? new Date(selectedItem.scheduledAt).toLocaleString() : 'Immediate'}
                </p>
              </div>
              <StatusBadge status={selectedItem.status} />
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="p-3 bg-slate-50 rounded border border-line">
                <span className="text-ink-mute block text-[11px]">Client Name</span>
                <span className="font-bold text-ink mt-0.5 block">{selectedItem.customerName || 'Direct Passenger'}</span>
              </div>

              <div className="p-3 bg-slate-50 rounded border border-line">
                <span className="text-ink-mute block text-[11px]">Vehicle Assigned</span>
                <span className="font-bold font-mono text-ink mt-0.5 block">{selectedItem.vehicleReg || 'Pending Allocation'}</span>
              </div>

              <div className="p-3 bg-slate-50 rounded border border-line">
                <span className="text-ink-mute block text-[11px]">Assigned Chauffeur</span>
                <span className="font-bold text-ink mt-0.5 block">{selectedItem.driverName || 'Pending Chauffeur'}</span>
              </div>

              <div className="p-3 bg-slate-50 rounded border border-line">
                <span className="text-ink-mute block text-[11px]">Pickup Location</span>
                <span className="font-bold text-ink mt-0.5 block">{selectedItem.pickupLocation || 'Main Hub'}</span>
              </div>
            </div>

            <div className="p-3 bg-slate-50 border border-line rounded text-xs text-ink-mute">
              Live transit status is synced in real-time from the driver duty mobile interface and GPS tracking telemetry.
            </div>

            <div className="pt-2 flex justify-end">
              <Button variant="secondary" size="sm" onClick={() => setSelectedItem(null)}>
                Close
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
export default SalesDispatchPage;
