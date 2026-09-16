import { Link } from 'react-router-dom';
import type { ColumnDef } from '@tanstack/react-table';
import { DataTable } from '@/shared/components/data/DataTable';
import { StatusBadge } from '@/shared/components/ui/Badge';
import { Badge } from '@/shared/components/ui/Badge';
import { Pagination } from '@/shared/components/data/Pagination';
import { useStaffMap } from '@/features/leads/hooks/useLeads';
import { LeadScoreBadge } from '@/features/leads/components/LeadScoreBadge';
import type { Lead, Paged } from '@/features/leads/types';

export function LeadTable({
  page,
  loading,
  error,
  onRetry,
  onPage,
}: {
  page: Paged<Lead> | undefined;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  onPage: (page: number) => void;
}) {
  const staffMap = useStaffMap();

  const columns: ColumnDef<Lead>[] = [
    {
      header: 'Lead',
      accessorKey: 'leadNumber',
      cell: ({ row }) => (
        <div>
          <Link to={`/admin/leads/${row.original._id}`} className="font-semibold text-brand-700 hover:underline">
            {row.original.leadNumber}
          </Link>
          <p className="text-xs text-ink-mute">{row.original.name} · {row.original.phone}</p>
        </div>
      ),
    },
    {
      header: 'Score',
      id: 'score',
      cell: ({ row }) => (
        <LeadScoreBadge
          score={row.original.score ?? 0}
          grade={row.original.scoreGrade ?? 'Cold'}
          breakdown={row.original.scoreBreakdown}
        />
      ),
    },
    {
      header: 'Trip',
      id: 'trip',
      cell: ({ row }) => (
        <span className="text-ink-soft">
          {[row.original.pickup, row.original.drop].filter(Boolean).join(' → ') || '—'}
        </span>
      ),
    },
    {
      header: 'Status',
      accessorKey: 'status',
      cell: (i) => <StatusBadge status={String(i.getValue())} />,
    },
    {
      header: 'Assigned',
      accessorKey: 'assignedUserId',
      cell: (i) => {
        const id = i.getValue() as string | undefined;
        return <span className="text-ink-soft">{(id && staffMap.get(id)) || '—'}</span>;
      },
    },
    {
      header: 'Priority',
      accessorKey: 'priority',
      cell: (i) => <Badge tone={String(i.getValue()) === 'urgent' ? 'danger' : 'neutral'}>{String(i.getValue())}</Badge>,
    },
    {
      header: 'Follow-up',
      accessorKey: 'nextFollowUpAt',
      cell: (i) => (i.getValue() ? new Date(String(i.getValue())).toLocaleDateString() : '—'),
    },
    {
      header: 'Actions',
      id: 'actions',
      cell: ({ row }) => (
        <div className="flex items-center gap-1.5">
          <Link
            to={`/admin/bookings/new?leadId=${row.original._id}`}
            className="inline-flex items-center rounded bg-brand-50 px-2 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-100 hover:text-brand-800"
            title="Step into booking wizard with this lead"
          >
            ⚡ Book
          </Link>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-3">
      <DataTable
        columns={columns}
        data={page?.data ?? []}
        loading={loading}
        error={error}
        onRetry={onRetry}
        emptyTitle="No leads found"
        emptyDescription="New website and manual leads will appear here."
      />
      {page && <Pagination meta={page.meta} onPage={onPage} />}
    </div>
  );
}
