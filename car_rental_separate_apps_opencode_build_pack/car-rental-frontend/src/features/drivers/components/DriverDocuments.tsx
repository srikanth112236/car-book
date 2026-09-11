import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';
import type { Driver } from '@/features/drivers/types';

export function DriverDocuments({ driver }: { driver: Driver }) {
  return (
    <Card>
      <CardTitle>Documents ({driver.documents.length})</CardTitle>
      {driver.documents.length === 0 ? (
        <p className="mt-3 text-sm text-ink-mute">
          No documents on file. Licence {driver.licenseNumber ? `(${driver.licenseNumber})` : 'number'} is tracked in the overview.
        </p>
      ) : (
        <ul className="mt-3 space-y-2">
          {driver.documents.map((d, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2 rounded-md border border-line p-3 text-sm">
              <span className="font-semibold">{d.type ?? 'Document'}</span>
              {d.number && <span className="font-mono text-xs text-ink-soft">{d.number}</span>}
              <span className="ml-auto">
                <Badge tone="neutral">{d.expiry ? new Date(d.expiry).toLocaleDateString() : 'No expiry'}</Badge>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
