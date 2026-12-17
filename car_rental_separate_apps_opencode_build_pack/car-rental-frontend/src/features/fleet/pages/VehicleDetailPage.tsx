import { useState } from 'react';
import { useParams, useNavigate, useSearchParams, Link } from 'react-router-dom';
import { useCan } from '@/app/permissions';
import { useVehicle, useDeleteVehicle } from '@/features/fleet/hooks/useFleet';
import { VehicleOverview } from '@/features/fleet/components/VehicleOverview';
import { VehicleSpecs } from '@/features/fleet/components/VehicleSpecs';
import { VehicleFeatures } from '@/features/fleet/components/VehicleFeatures';
import { VehicleDocuments } from '@/features/fleet/components/VehicleDocuments';
import { VehicleMaintenance } from '@/features/fleet/components/VehicleMaintenance';
import { VehicleWorkOrders } from '@/features/fleet/components/VehicleWorkOrders';
import { AssetCompliancePanel } from '@/features/fleet/components/AssetCompliancePanel';
import { VehicleBlocksPanel } from '@/features/fleet/components/VehicleBlocksPanel';
import { VehicleMaintenancePlans } from '@/features/fleet/components/VehicleMaintenancePlans';
import { VehicleFuelLogs } from '@/features/fleet/components/VehicleFuelLogs';
import { VehicleTyres } from '@/features/fleet/components/VehicleTyres';
import { VehicleIncidents } from '@/features/fleet/components/VehicleIncidents';
import { VehicleTelematicsPanel } from '@/features/fleet/components/VehicleTelematicsPanel';
import { VehicleFinancialsPanel } from '@/features/fleet/components/VehicleFinancialsPanel';
import { VehicleHistory } from '@/features/fleet/components/VehicleHistory';
import { VehicleLifecyclePanel } from '@/features/fleet/components/VehicleLifecyclePanel';
import { VehicleForm } from '@/features/fleet/components/VehicleForm';
import { FleetPageHeader } from '@/features/fleet/components/FleetHelp';
import { Tabs } from '@/shared/components/ui/Tabs';
import { Button } from '@/shared/components/ui/Button';
import { Drawer } from '@/shared/components/ui/Drawer';
import { Modal } from '@/shared/components/ui/Modal';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';

/** Tab ids accepted from `?tab=` deep links (unknown values fall back to overview). */
const VEHICLE_TAB_IDS = new Set([
  'overview',
  'specs',
  'features',
  'documents',
  'compliance',
  'availability',
  'maintenance',
  'plans',
  'work-orders',
  'fuel',
  'tyres',
  'incidents',
  'telematics',
  'financials',
  'lifecycle',
  'history',
]);

export function VehicleDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const can = useCan();
  const { data: vehicle, isLoading, error, refetch } = useVehicle(id);
  const [searchParams] = useSearchParams();
  // Deep links such as "Add vehicle papers" (?tab=compliance) open that tab.
  const requestedTab = searchParams.get('tab') || '';
  const initialTab = VEHICLE_TAB_IDS.has(requestedTab) ? requestedTab : 'overview';

  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const deleteMutation = useDeleteVehicle(() => {
    navigate('/admin/vehicles');
  });

  if (!can('vehicles.view')) return <AccessDenied permission="vehicles.view" />;
  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!vehicle) return <ErrorState error={new Error('Vehicle not found')} />;

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2 text-xs font-semibold text-ink-mute">
        <Link to="/admin/vehicles" className="transition-colors hover:text-brand-700">
          ← Back to vehicles
        </Link>
      </div>

      <FleetPageHeader
        title={vehicle.registrationNumber}
        description={[vehicle.make, vehicle.model, vehicle.variant].filter(Boolean).join(' ') || 'Vehicle details'}
        help={{
          title: 'This vehicle — what each tab is for',
          intro:
            'Everything about one vehicle lives here: its details, papers, servicing, money and history. Use the tabs to move between them.',
          sections: [
            { heading: 'Overview and specifications', body: 'Photos, key details, seating, fuel and the extra equipment fitted.' },
            { heading: 'Papers and compliance', body: 'Insurance, registration, fitness, permits and pollution papers, with expiry dates and reminders.' },
            { heading: 'Service and repairs', body: 'Service schedule, repair jobs, fuel entries, tyres and breakdowns for this vehicle.' },
            { heading: 'Money', body: 'Purchase price, EMI or lease and monthly running cost. These feed your profit reports.' },
            { heading: 'Availability and history', body: 'Dates the vehicle is blocked, past trips, and a full record of changes.' },
            { heading: 'Moving to another branch', body: 'Use “Move to branch” when a vehicle changes base. The move is recorded in the history.' },
          ],
        }}
        actions={
          can('vehicles.manage') ? (
            <div className="flex items-center gap-2">
              <Button onClick={() => setEditing(true)} variant="secondary">
                Edit vehicle
              </Button>
              <Button variant="danger" onClick={() => setConfirmDelete(true)}>
                Retire vehicle
              </Button>
            </div>
          ) : undefined
        }
      />

      <Tabs
        defaultTab={initialTab}
        tabs={[
          { id: 'overview', label: 'Overview', content: <VehicleOverview vehicle={vehicle} /> },
          { id: 'specs', label: 'Details', content: <VehicleSpecs vehicle={vehicle} /> },
          { id: 'features', label: 'Extras', content: <VehicleFeatures vehicle={vehicle} /> },
          { id: 'documents', label: 'Papers', content: <VehicleDocuments vehicle={vehicle} /> },
          { id: 'compliance', label: 'Legal status', content: <AssetCompliancePanel vehicle={vehicle} onSaved={() => void refetch()} /> },
          { id: 'availability', label: 'Blocked dates', content: <VehicleBlocksPanel vehicleId={vehicle._id} /> },
          { id: 'maintenance', label: 'Service log', content: <VehicleMaintenance vehicle={vehicle} /> },
          { id: 'plans', label: 'Service schedule', content: <VehicleMaintenancePlans vehicle={vehicle} /> },
          { id: 'work-orders', label: 'Repairs', content: <VehicleWorkOrders vehicleId={vehicle._id} /> },
          { id: 'fuel', label: 'Fuel', content: <VehicleFuelLogs vehicle={vehicle} /> },
          { id: 'tyres', label: 'Tyres', content: <VehicleTyres vehicle={vehicle} /> },
          { id: 'incidents', label: 'Breakdowns', content: <VehicleIncidents vehicle={vehicle} /> },
          { id: 'telematics', label: 'Tracker', content: <VehicleTelematicsPanel vehicleId={vehicle._id} /> },
          { id: 'financials', label: 'Money', content: <VehicleFinancialsPanel vehicle={vehicle} onSaved={() => void refetch()} /> },
          { id: 'lifecycle', label: 'Move to branch', content: <VehicleLifecyclePanel vehicle={vehicle} onSaved={() => void refetch()} /> },
          { id: 'history', label: 'History', content: <VehicleHistory vehicleId={vehicle._id} /> },
        ]}
      />

      {/* Edit Vehicle Drawer */}
      <Drawer open={editing} onClose={() => setEditing(false)} title={`Edit Vehicle — ${vehicle.registrationNumber}`}>
        <VehicleForm
          vehicle={vehicle}
          onDone={() => {
            setEditing(false);
            void refetch();
          }}
        />
      </Drawer>

      {/* Delete Vehicle Modal */}
      <Modal open={confirmDelete} onClose={() => setConfirmDelete(false)} title="Retire this vehicle?">
        <div className="space-y-4 p-1">
          <p className="text-sm text-slate-600">
            <strong className="text-slate-900">{vehicle.registrationNumber}</strong> will be marked as retired and removed
            from booking and dispatch lists.
          </p>
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            Past trips, invoices and papers stay in your records. This cannot be undone from here.
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setConfirmDelete(false)}>
              Keep vehicle
            </Button>
            <Button variant="danger" loading={deleteMutation.isPending} onClick={() => deleteMutation.mutate(vehicle._id)}>
              Retire vehicle
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
