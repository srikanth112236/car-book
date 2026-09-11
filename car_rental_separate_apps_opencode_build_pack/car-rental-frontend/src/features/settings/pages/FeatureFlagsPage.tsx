import { useCan } from '@/app/permissions';
import { useFeatureFlags, useSetFlag } from '@/features/settings/hooks/useSettings';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Switch } from '@/shared/components/ui/Switch';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';

const FLAG_DOCS: Record<string, string> = {
  multiBranch: 'Branch scoping across leads, bookings and reports.',
  customerPortal: 'Customer self-service portal routes.',
  rewards: 'Points, ledger and redemption flows.',
  referrals: 'Referral lifecycle and payouts.',
  onlinePayments: 'Gateway payments (keep off until configured).',
  advancedReports: 'Driver performance and conversion analytics.',
};

import { useBranchStore } from '@/app/branch-store';

/** Developer area — ordinary admins never see the toggles. */
export function FeatureFlagsPage() {
  const can = useCan();
  const canManage = can('features.manage');
  const { activeBranchName } = useBranchStore();
  const { data, isLoading, error, refetch } = useFeatureFlags(true);
  const { mutate, isPending } = useSetFlag();

  if (!can('settings.manage')) return <AccessDenied permission="settings.manage" />;
  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Feature flags & Modular Toggles"
        description={`Developer-controlled feature gates — Active Hub: ${activeBranchName}`}
        actions={
          <span className="px-3 py-1 bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-xs rounded-full">
            📍 Hub: {activeBranchName}
          </span>
        }
      />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {Object.entries(data ?? {}).map(([key, on]) => (
          <Card key={key}>
            <div className="flex items-center justify-between gap-3">
              <div>
                <CardTitle><code className="font-mono">{key}</code></CardTitle>
                <CardDescription>{FLAG_DOCS[key] ?? 'Feature toggle.'}</CardDescription>
              </div>
              <Switch
                checked={Boolean(on)}
                disabled={!canManage || isPending}
                onCheckedChange={(v) => mutate({ key, on: v })}
                label={`Toggle ${key}`}
              />
            </div>
            {!canManage && <p className="mt-2 text-xs text-ink-mute">Read-only — needs the developer features permission.</p>}
          </Card>
        ))}
      </div>
    </div>
  );
}
