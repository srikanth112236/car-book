import { Link, useParams } from 'react-router-dom';
import { useLead } from '@/features/leads/hooks/useLeads';
import { useCan } from '@/app/permissions';
import { LeadOverview } from '@/features/leads/components/LeadOverview';
import { LeadTimeline } from '@/features/leads/components/LeadTimeline';
import { LeadNotes } from '@/features/leads/components/LeadNotes';
import { LeadFollowUps } from '@/features/leads/components/LeadFollowUps';
import { LeadActions } from '@/features/leads/components/LeadActions';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Tabs } from '@/shared/components/ui/Tabs';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';

export function LeadDetailPage() {
  const { id } = useParams<{ id: string }>();
  const can = useCan();
  const { data: lead, isLoading, error, refetch } = useLead(id);

  if (!can('leads.view')) return <AccessDenied permission="leads.view" />;
  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!lead) return <ErrorState error={new Error('Lead not found')} />;

  return (
    <div className="space-y-5">
      <PageHeader
        title={lead.leadNumber}
        description={`${lead.name} · ${lead.phone}`}
        actions={<LeadActions lead={lead} />}
      />
      {lead.customerId && (
        <p className="text-sm">
          <Link to={`/admin/customers/${lead.customerId}`} className="font-medium text-brand-700 hover:underline">
            View linked customer →
          </Link>
        </p>
      )}
      <Tabs
        defaultTab="overview"
        tabs={[
          { id: 'overview', label: 'Overview', content: <LeadOverview lead={lead} /> },
          { id: 'timeline', label: 'Timeline', content: <LeadTimeline entries={lead.timeline} /> },
          {
            id: 'engage',
            label: 'Notes & follow-ups',
            content: (
              <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                <LeadNotes leadId={lead._id} timeline={lead.timeline} />
                <LeadFollowUps leadId={lead._id} />
              </div>
            ),
          },
        ]}
      />
    </div>
  );
}
