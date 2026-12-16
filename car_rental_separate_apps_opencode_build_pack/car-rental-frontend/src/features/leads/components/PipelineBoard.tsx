import { useMemo } from 'react';
import { PipelineColumn } from './PipelineColumn';
import { PIPELINE_COLUMNS, type Lead } from '@/features/leads/types';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { EmptyState } from '@/shared/components/feedback/EmptyState';

export function PipelineBoard({
  leads,
  loading,
  error,
  onRetry,
  onMove,
  canEdit,
}: {
  leads: Lead[];
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  onMove: (id: string, status: string) => void;
  canEdit: boolean;
}) {
  const grouped = useMemo(() => {
    const map = new Map<string, Lead[]>();
    for (const s of PIPELINE_COLUMNS) map.set(s, []);
    for (const lead of leads) {
      const bucket = map.get(lead.status) ?? map.get('New');
      bucket?.push(lead);
    }
    return map;
  }, [leads]);

  if (loading) {
    return (
      <div className="flex gap-3 overflow-x-auto pb-4 snap-x [contain:paint]">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-64 w-72 shrink-0" />
        ))}
      </div>
    );
  }
  if (error) return <ErrorState error={error} onRetry={onRetry} />;
  if (leads.length === 0) {
    return <EmptyState title="Pipeline is empty" description="New leads will land in the first column." />;
  }

  return (
    <div className="flex gap-3 overflow-x-auto pb-4 snap-x [contain:paint]">
      {PIPELINE_COLUMNS.map((status) => (
        <PipelineColumn
          key={status}
          status={status}
          leads={grouped.get(status) ?? []}
          onMove={onMove}
          onDropLead={onMove}
          canEdit={canEdit}
        />
      ))}
    </div>
  );
}
