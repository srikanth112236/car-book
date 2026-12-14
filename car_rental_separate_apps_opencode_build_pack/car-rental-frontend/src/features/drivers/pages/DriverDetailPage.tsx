import { useParams } from 'react-router-dom';
import { useCan } from '@/app/permissions';
import { useDriver } from '@/features/drivers/hooks/useDrivers';
import { DriverOverview } from '@/features/drivers/components/DriverOverview';
import { DriverDocuments } from '@/features/drivers/components/DriverDocuments';
import { DriverAssignments } from '@/features/drivers/components/DriverAssignments';
import { DriverPerformance } from '@/features/drivers/components/DriverPerformance';
import { DriverRosterRequests } from '@/features/drivers/components/DriverRosterRequests';
import { DriverTimeline } from '@/features/drivers/components/DriverTimeline';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Tabs } from '@/shared/components/ui/Tabs';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';

export function DriverDetailPage() {
  const { id } = useParams<{ id: string }>();
  const can = useCan();
  const { data: driver, isLoading, error, refetch } = useDriver(id);

  if (!can('drivers.view')) return <AccessDenied permission="drivers.view" />;
  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!driver) return <ErrorState error={new Error('Driver not found')} />;

  return (
    <div className="space-y-5">
      <PageHeader title={driver.name} description={driver.phone} />
      <Tabs
        defaultTab="overview"
        tabs={[
          { id: 'overview', label: 'Overview', content: <DriverOverview driver={driver} /> },
          { id: 'documents', label: 'Documents', content: <DriverDocuments driver={driver} /> },
          { id: 'assignments', label: 'Assignments', content: <DriverAssignments driver={driver} /> },
          { id: 'roster', label: 'Roster', content: <DriverRosterRequests driver={driver} /> },
          { id: 'performance', label: 'Performance', content: <DriverPerformance driver={driver} /> },
          { id: 'timeline', label: '360 Timeline', content: <DriverTimeline driver={driver} /> },
        ]}
      />
    </div>
  );
}
