import { Link, useParams } from 'react-router-dom';
import { useCan } from '@/app/permissions';
import { REPORTS } from '@/features/reports/reports-config';
import { ReportView } from '@/features/reports/components/ReportView';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { useBranchStore } from '@/app/branch-store';

export function ReportDetailPage() {
  const { key } = useParams<{ key: string }>();
  const can = useCan();
  const { activeBranchName } = useBranchStore();
  const def = REPORTS.find((r) => r.key === key);

  if (!can('reports.view')) return <AccessDenied permission="reports.view" />;
  if (!def) return <AccessDenied permission="reports.view" />;

  return (
    <div className="space-y-5">
      <Link
        to="/admin/reports"
        className="inline-flex w-fit items-center gap-1.5 text-sm font-semibold text-brand-700 hover:underline"
      >
        ← Back to Reports
      </Link>
      <PageHeader
        title={`${def.label} report`}
        description={`${def.description} — Active Hub: ${activeBranchName}`}
        actions={
          <span className="px-3 py-1 bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-xs rounded-full">
            📍 Hub: {activeBranchName}
          </span>
        }
      />
      <ReportView reportKey={def.key} />
    </div>
  );
}
