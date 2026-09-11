import { useState, useMemo } from 'react';
import { useCan } from '@/app/permissions';
import { useLeads } from '@/features/leads/hooks/useLeads';
import { LeadFiltersBar } from '@/features/leads/components/LeadFilters';
import { LeadTable } from '@/features/leads/components/LeadTable';
import { LeadForm } from '@/features/leads/components/LeadForm';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Button } from '@/shared/components/ui/Button';
import { Drawer } from '@/shared/components/ui/Drawer';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { salesExecutiveOptionsApi, branchOptionsApi } from '@/features/leads/api/lookup.api';
import { useQuery } from '@tanstack/react-query';
import type { LeadFilters } from '@/features/leads/types';
import { useBranchStore } from '@/app/branch-store';

export function LeadListPage() {
  const can = useCan();
  const [filters, setFilters] = useState<LeadFilters>({ page: 1 });
  const [creating, setCreating] = useState(false);
  const { activeBranchId, activeBranchName, activeCity } = useBranchStore();
  const { data, isLoading, error, refetch } = useLeads({
    ...filters,
    branchId: activeBranchId === 'all' ? undefined : activeBranchId,
  });

  const { data: salesExecutives } = useQuery({
    queryKey: ['lookup', 'sales-executives'],
    queryFn: salesExecutiveOptionsApi.list,
    enabled: can('leads.assign') || can('leads.view'),
  });
  const { data: branches } = useQuery({
    queryKey: ['lookup', 'branches'],
    queryFn: branchOptionsApi.list,
    enabled: can('settings.manage'),
  });

  const filteredPage = useMemo(() => {
    if (!data) return data;
    if (activeBranchId === 'all') return data;

    const filtered = (data.data || []).filter((lead: any) => {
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

    return {
      ...data,
      data: filtered,
    };
  }, [data, activeBranchId, activeCity]);

  if (!can('leads.view')) return <AccessDenied permission="leads.view" />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Leads"
        description={`Website, phone and referral inquiries in one queue — Active Hub: ${activeBranchName}`}
        actions={
          <div className="flex items-center gap-2">
            <span className="px-3 py-1 bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-xs rounded-full">
              📍 Hub: {activeBranchName}
            </span>
            {can('leads.create') ? <Button onClick={() => setCreating(true)}>New lead</Button> : undefined}
          </div>
        }
      />
      <LeadFiltersBar
        values={filters}
        onChange={(patch) => setFilters((f) => ({ ...f, ...patch }))}
        staffOptions={(salesExecutives ?? []).map((s) => ({ value: s._id, label: `${s.name}${s.email ? ` (${s.email})` : ''}` }))}
        branchOptions={(branches ?? []).map((b) => ({ value: b._id, label: b.name }))}
      />
      <LeadTable
        page={filteredPage}
        loading={isLoading}
        error={error}
        onRetry={() => void refetch()}
        onPage={(page) => setFilters((f) => ({ ...f, page }))}
      />
      <Drawer open={creating} onClose={() => setCreating(false)} title="New lead">
        <LeadForm onDone={() => setCreating(false)} />
      </Drawer>
    </div>
  );
}
