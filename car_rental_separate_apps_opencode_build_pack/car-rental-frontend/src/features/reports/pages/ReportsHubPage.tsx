import { Link } from 'react-router-dom';
import { useCan } from '@/app/permissions';
import { REPORTS } from '@/features/reports/reports-config';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { useBranchStore } from '@/app/branch-store';

export function ReportsHubPage() {
  const can = useCan();
  const { activeBranchName } = useBranchStore();

  if (!can('reports.view')) return <AccessDenied permission="reports.view" />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Reports"
        description={`Filter, inspect and export every domain — Active Hub: ${activeBranchName}`}
        actions={
          <span className="px-3 py-1 bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-xs rounded-full">
            📍 Hub: {activeBranchName}
          </span>
        }
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {REPORTS.map((r) => (
          <Link key={r.key} to={`/admin/reports/${r.key}`} className="block">
            <Card>
              <CardTitle>{r.label}</CardTitle>
              <CardDescription>{r.description}</CardDescription>
            </Card>
          </Link>
        ))}
        <Link to="/admin/reports/360" className="block">
          <Card>
            <CardTitle>Asset &amp; Operator 360</CardTitle>
            <CardDescription>
              Per-asset P&amp;L, compliance, fuel, maintenance, incidents and trips; per-operator eligibility and performance.
            </CardDescription>
          </Card>
        </Link>
      </div>
    </div>
  );
}
