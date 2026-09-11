import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';
import type { Vehicle } from '@/features/fleet/types';

export function VehicleFeatures({ vehicle }: { vehicle: Vehicle }) {
  return (
    <Card>
      <CardTitle>Features ({vehicle.featureIds.length})</CardTitle>
      {vehicle.featureIds.length === 0 ? (
        <p className="mt-3 text-sm text-ink-mute">No features recorded for this vehicle.</p>
      ) : (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {vehicle.featureIds.map((f) => (
            <Badge key={f} tone="brand">{f}</Badge>
          ))}
        </div>
      )}
    </Card>
  );
}
