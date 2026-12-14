import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '@/lib/api-client';
import { useCan } from '@/app/permissions';
import { useVehicles, useDeleteVehicle, useVehicleCatalogues } from '@/features/fleet/hooks/useFleet';
import { VehicleTable } from '@/features/fleet/components/VehicleTable';
import { VehicleGrid } from '@/features/fleet/components/VehicleGrid';
import { VehicleForm } from '@/features/fleet/components/VehicleForm';
import { FleetNote, FleetPageHeader } from '@/features/fleet/components/FleetHelp';
import { vehicleStatusInfo } from '@/features/fleet/fleet-copy';
import { Button } from '@/shared/components/ui/Button';
import { Select } from '@/shared/components/ui/Select';
import { Drawer } from '@/shared/components/ui/Drawer';
import { Modal } from '@/shared/components/ui/Modal';
import { Pagination } from '@/shared/components/data/Pagination';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { Card } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';
import { VEHICLE_STATUSES, type Vehicle } from '@/features/fleet/types';
import { useBranchStore } from '@/app/branch-store';

const HELP = {
  title: 'Vehicles — how this page works',
  intro:
    'This is the list of every vehicle in the branch you picked at the top of the screen. Use it to add vehicles, keep their papers and service records up to date, and see what needs attention today.',
  sections: [
    {
      heading: 'The number cards at the top',
      body: 'Each card counts vehicles in one situation. Click a card to show only those vehicles. Click it again to see everything.',
    },
    {
      heading: 'Ready to rent, on a trip, in the workshop',
      body: 'A vehicle is “ready to rent” when it is free right now. “On a trip” means a customer has it. “In the workshop” means it is being serviced and should not be booked.',
    },
    {
      heading: 'Needs attention',
      body: 'Papers that expire within 30 days, bookings that are late back, and vehicles with no documents appear here. Open the vehicle to fix it.',
    },
    {
      heading: 'Add or edit a vehicle',
      body: 'Use “Add vehicle” for a new one. Open any vehicle card to edit its details, upload papers, log fuel, service and tyres, and move it to another branch.',
    },
    {
      heading: 'Make it yours',
      body: 'Vehicle categories, extra features and asset classes are all editable. Set them up once to match how your business talks about vehicles.',
    },
  ],
};

export function VehiclesPage() {
  const can = useCan();
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');

  const [creating, setCreating] = useState(false);
  const [editingVehicle, setEditingVehicle] = useState<Vehicle | null>(null);
  const [deletingVehicle, setDeletingVehicle] = useState<Vehicle | null>(null);

  const { activeBranchId, activeBranchName } = useBranchStore();
  const { data, isLoading, error, refetch } = useVehicles({
    status: status || undefined,
    search: search || undefined,
    page,
    branchId: activeBranchId,
  });

  const { data: health } = useQuery({
    queryKey: ['fleet', 'health', activeBranchId],
    queryFn: () =>
      api<any>(`/fleet/health${activeBranchId !== 'all' ? `?branchId=${encodeURIComponent(activeBranchId)}` : ''}`),
  });

  const deleteMutation = useDeleteVehicle(() => setDeletingVehicle(null));
  const { categories: categoryNames, features: featureNames } = useVehicleCatalogues();

  const filteredPage = useMemo(() => {
    if (!data) return data;
    if (activeBranchId === 'all') return data;

    const filtered = (data.data || []).filter((v: any) => {
      if (v.branchId) return v.branchId.toLowerCase() === activeBranchId.toLowerCase();
      return true;
    });

    return { ...data, data: filtered };
  }, [data, activeBranchId]);

  if (!can('vehicles.view')) return <AccessDenied permission="vehicles.view" />;

  const statusCards = [
    { key: '', label: 'All vehicles', meaning: 'Everything in this branch', count: health?.summary?.vehicles },
    { key: 'Available', label: 'Ready to rent', meaning: 'Free and bookable now', count: health?.summary?.availableVehicles },
    { key: 'On Trip', label: 'On a trip', meaning: 'Out with a customer', count: health?.summary?.onTripVehicles },
    { key: 'Maintenance', label: 'In the workshop', meaning: 'Being serviced or repaired', count: health?.summary?.maintenanceVehicles },
    { key: 'Reserved', label: 'Held', meaning: 'Saved for an upcoming booking', count: health?.statusCounts?.Reserved },
  ];

  const expiring = (health?.expiringDocuments || []).slice(0, 5);
  const attentionCount =
    Number(health?.summary?.expiringDocuments ?? 0) +
    Number(health?.summary?.overdueReturns ?? 0) +
    Number(health?.summary?.unpaidActive ?? 0) +
    Number(health?.exceptions?.missingDocuments?.length ?? 0);

  return (
    <div className="space-y-5">
      <FleetPageHeader
        title="Vehicles"
        description={`Every vehicle in ${activeBranchName}. Add new ones, keep papers and servicing up to date, and see what needs attention.`}
        help={HELP}
        actions={
          can('vehicles.manage') ? (
            <Button onClick={() => setCreating(true)}>+ Add vehicle</Button>
          ) : undefined
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {statusCards.map((card) => {
          const active = status === card.key;
          return (
            <button
              key={card.label}
              type="button"
              onClick={() => {
                setStatus(active ? '' : card.key);
                setPage(1);
              }}
              aria-pressed={active}
              className={`rounded-xl border p-3 text-left transition ${
                active ? 'border-brand-600 bg-brand-50' : 'border-line bg-surface hover:border-brand-500'
              }`}
            >
              <div className="text-[11px] font-bold uppercase tracking-wide text-ink-mute">{card.label}</div>
              <div className="mt-1 text-2xl font-bold text-ink">{card.count ?? '—'}</div>
              <div className="mt-0.5 text-[11px] text-ink-mute">{card.meaning}</div>
            </button>
          );
        })}
      </div>

      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-ink">Needs attention</h2>
            <p className="mt-0.5 text-sm text-ink-soft">
              {attentionCount > 0
                ? `${attentionCount} thing(s) need a look before they affect bookings.`
                : 'Nothing needs attention right now.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            <Link to="/admin/documents" className="rounded-full border border-line px-3 py-1 text-ink-soft hover:border-brand-500">
              Papers expiring: <strong className="text-ink">{health?.summary?.expiringDocuments ?? 0}</strong>
            </Link>
            <Link to="/admin/fleet-ops" className="rounded-full border border-line px-3 py-1 text-ink-soft hover:border-brand-500">
              Overdue returns: <strong className="text-ink">{health?.summary?.overdueReturns ?? 0}</strong>
            </Link>
            <Link to="/admin/finance/revenue" className="rounded-full border border-line px-3 py-1 text-ink-soft hover:border-brand-500">
              Trips with balance due: <strong className="text-ink">{health?.summary?.unpaidActive ?? 0}</strong>
            </Link>
            <Link to="/admin/compliance" className="rounded-full border border-line px-3 py-1 text-ink-soft hover:border-brand-500">
              No papers: <strong className="text-ink">{health?.exceptions?.missingDocuments?.length ?? 0}</strong>
            </Link>
          </div>
        </div>

        {expiring.length > 0 && (
          <ul className="mt-3 divide-y divide-line text-sm">
            {expiring.map((doc: any) => {
              const days = Math.ceil((new Date(doc.expiryDate).getTime() - Date.now()) / 86400000);
              return (
                <li key={`${doc.vehicleId}-${doc.documentType}-${doc.expiryDate}`} className="flex flex-wrap items-center gap-2 py-2">
                  <Link to={`/admin/vehicles/${doc.vehicleId}`} className="font-semibold text-brand-700 hover:underline">
                    {doc.registrationNumber}
                  </Link>
                  <span className="text-ink-soft">{doc.documentType}</span>
                  <span className="ml-auto text-xs text-ink-mute">
                    {new Date(doc.expiryDate).toLocaleDateString()}
                  </span>
                  <Badge tone={days < 0 ? 'danger' : 'warn'}>
                    {days < 0 ? `Expired ${-days} day(s) ago` : `Expires in ${days} day(s)`}
                  </Badge>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <div className="card space-y-3 p-4">
        <form
          className="flex flex-wrap items-end justify-between gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setPage(1);
          }}
        >
          <div className="flex flex-1 flex-wrap items-end gap-3">
            <div className="min-w-52 flex-1">
              <label htmlFor="vh-search" className="field-label">Search</label>
              <input
                id="vh-search"
                type="search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Number plate, make or model"
                className="h-10 w-full rounded-md border border-line bg-surface px-3 text-sm focus:border-brand-500"
              />
            </div>
            <div className="min-w-44">
              <label htmlFor="vh-status" className="field-label">Show only</label>
              <Select
                id="vh-status"
                placeholder="All vehicles"
                value={status}
                options={VEHICLE_STATUSES.map((s) => ({ value: s, label: vehicleStatusInfo(s).label }))}
                onChange={(v) => {
                  setStatus(v);
                  setPage(1);
                }}
              />
            </div>
          </div>

          <div className="flex items-center gap-1 rounded-lg border border-line bg-brand-50/40 p-1">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`rounded-md px-3 py-1.5 text-xs font-bold transition ${viewMode === 'grid' ? 'bg-surface text-brand-700 shadow-sm' : 'text-ink-soft hover:text-ink'}`}
            >
              Cards
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`rounded-md px-3 py-1.5 text-xs font-bold transition ${viewMode === 'table' ? 'bg-surface text-brand-700 shadow-sm' : 'text-ink-soft hover:text-ink'}`}
            >
              Table
            </button>
          </div>
        </form>
        {status && (
          <FleetNote>
            Showing only “{vehicleStatusInfo(status).label}” — {vehicleStatusInfo(status).meaning.toLowerCase()}{' '}
            <button type="button" className="font-semibold underline" onClick={() => setStatus('')}>
              Show all vehicles
            </button>
          </FleetNote>
        )}
      </div>

      {viewMode === 'grid' ? (
        <div className="space-y-4">
          <VehicleGrid
            vehicles={filteredPage?.data ?? []}
            loading={isLoading}
            onEdit={(v) => setEditingVehicle(v)}
            onDelete={(v) => setDeletingVehicle(v)}
            categoryNames={categoryNames}
            featureNames={featureNames}
          />
          {filteredPage && <Pagination meta={filteredPage.meta} onPage={setPage} />}
        </div>
      ) : (
        <VehicleTable
          page={filteredPage}
          loading={isLoading}
          error={error}
          onRetry={() => void refetch()}
          onPage={setPage}
          categoryNames={categoryNames}
        />
      )}

      <Drawer open={creating} onClose={() => setCreating(false)} title="Add a vehicle">
        <VehicleForm onDone={() => setCreating(false)} />
      </Drawer>

      <Drawer
        open={Boolean(editingVehicle)}
        onClose={() => setEditingVehicle(null)}
        title={`Edit ${editingVehicle?.registrationNumber || 'vehicle'}`}
      >
        {editingVehicle && <VehicleForm vehicle={editingVehicle} onDone={() => setEditingVehicle(null)} />}
      </Drawer>

      <Modal open={Boolean(deletingVehicle)} onClose={() => setDeletingVehicle(null)} title="Retire this vehicle?">
        <div className="space-y-4 p-1">
          <p className="text-sm text-slate-600">
            <strong className="text-slate-900">{deletingVehicle?.registrationNumber}</strong>{' '}
            {[deletingVehicle?.make, deletingVehicle?.model].filter(Boolean).join(' ')} will be marked as retired and
            removed from booking and dispatch lists.
          </p>
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            Past trips, invoices and papers stay in your records. This cannot be undone from here.
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setDeletingVehicle(null)}>
              Keep vehicle
            </Button>
            <Button
              variant="danger"
              loading={deleteMutation.isPending}
              onClick={() => deletingVehicle && deleteMutation.mutate(deletingVehicle._id)}
            >
              Retire vehicle
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
