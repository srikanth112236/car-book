import { useMemo } from 'react';
import { useCan } from '@/app/permissions';
import { useMoveLead, usePipelineLeads } from '@/features/leads/hooks/useLeads';
import { PipelineBoard } from '@/features/leads/components/PipelineBoard';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { useToast } from '@/shared/components/feedback/Toast';
import { useBranchStore } from '@/app/branch-store';

export function LeadPipelinePage() {
  const can = useCan();
  const toast = useToast();
  const { activeBranchId, activeBranchName, activeCity } = useBranchStore();
  const { data, isLoading, error, refetch } = usePipelineLeads(activeBranchId);
  const { mutate } = useMoveLead();
  const canEdit = can('leads.edit');

  const filteredLeads = useMemo(() => {
    const list = data?.data ?? [];
    if (activeBranchId === 'all') return list;

    return list.filter((lead: any) => {
      if (lead.branchId) {
        return lead.branchId.toLowerCase() === activeBranchId.toLowerCase();
      }
      if (lead.city || lead.pickupCity) {
        return (
          (lead.city && lead.city.toLowerCase() === activeCity.toLowerCase()) ||
          (lead.pickupCity && lead.pickupCity.toLowerCase() === activeCity.toLowerCase())
        );
      }
      return false;
    });
  }, [data, activeBranchId, activeCity]);

  if (!can('leads.view')) return <AccessDenied permission="leads.view" />;

  const handleMove = (id: string, status: string) => {
    mutate(
      { id, status },
      {
        onSuccess: () => toast(`Moved to ${status}`, 'ok'),
        onError: () => void refetch(),
      },
    );
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Lead pipeline"
        description={`Drag cards between stages — Active Hub: ${activeBranchName}`}
        actions={
          <span className="px-3 py-1 bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-xs rounded-full">
            📍 Hub: {activeBranchName}
          </span>
        }
      />
      <PipelineBoard
        leads={filteredLeads}
        loading={isLoading}
        error={error}
        onRetry={() => void refetch()}
        onMove={handleMove}
        canEdit={canEdit}
      />
    </div>
  );
}
