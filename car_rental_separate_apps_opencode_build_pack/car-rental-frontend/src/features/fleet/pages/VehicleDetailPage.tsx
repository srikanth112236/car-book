import { useParams } from 'react-router-dom';
import { useCan } from '@/app/permissions';
import { useVehicle } from '@/features/fleet/hooks/useFleet';
import { VehicleOverview } from '@/features/fleet/components/VehicleOverview';
import { VehicleSpecs } from '@/features/fleet/components/VehicleSpecs';
import { VehicleFeatures } from '@/features/fleet/components/VehicleFeatures';
import { VehicleDocuments } from '@/features/fleet/components/VehicleDocuments';
import { VehicleMaintenance } from '@/features/fleet/components/VehicleMaintenance';
import { VehicleHistory } from '@/features/fleet/components/VehicleHistory';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Tabs } from '@/shared/components/ui/Tabs';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';

export function VehicleDetailPage() {
  const { id } = useParams<{ id: string }>();
  const can = useCan();
  const { data: vehicle, isLoading, error, refetch } = useVehicle(id);

  if (!can('vehicles.view')) return <AccessDenied permission="vehicles.view" />;
  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!vehicle) return <ErrorState error={new Error('Vehicle not found')} />;

  return (
    <div className="space-y-5">
      <PageHeader title={vehicle.registrationNumber} description={[vehicle.make, vehicle.model].filter(Boolean).join(' ') || 'Vehicle details'} />
      <Tabs
        defaultTab="overview"
        tabs={[
          { id: 'overview', label: 'Overview', content: <VehicleOverview vehicle={vehicle} /> },
          { id: 'specs', label: 'Specifications', content: <VehicleSpecs vehicle={vehicle} /> },
          { id: 'features', label: 'Features', content: <VehicleFeatures vehicle={vehicle} /> },
          { id: 'documents', label: 'Documents', content: <VehicleDocuments vehicle={vehicle} /> },
          { id: 'maintenance', label: 'Maintenance', content: <VehicleMaintenance vehicle={vehicle} /> },
          { id: 'history', label: 'History', content: <VehicleHistory vehicleId={vehicle._id} /> },
        ]}
      />
    </div>
  );
}
