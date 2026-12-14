import { useState } from 'react';
import { useCan } from '@/app/permissions';
import { useAdvanceReferral, useReferrals, useSaveReferralConfig } from '@/features/rewards/hooks/useRewards';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { StatusBadge } from '@/shared/components/ui/Badge';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { EmptyState } from '@/shared/components/feedback/EmptyState';

const NEXT: Record<string, string[]> = {
  SignedUp: ['QualifyingBooking'],
  QualifyingBooking: ['Paid'],
  Paid: ['RideCompleted'],
  RideCompleted: ['Rewarded'],
};

import { useBranchStore } from '@/app/branch-store';

export function ReferralsPage() {
  const can = useCan();
  const { activeBranchId, activeBranchName } = useBranchStore();
  const [status, setStatus] = useState('');
  const { data, isLoading, error, refetch } = useReferrals(status, activeBranchId !== 'all' ? activeBranchId : undefined);
  const { mutate: advance, isPending } = useAdvanceReferral();
  const { mutate: saveConfig, isPending: saving } = useSaveReferralConfig();
  const [cfg, setCfg] = useState({ referrerPoints: '100', referredPoints: '50', minimumBooking: '0' });

  if (!can('referrals.view')) return <AccessDenied permission="referrals.view" />;

  const rewarded = (data ?? []).filter((r) => r.status === 'Rewarded').length;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Referrals Program"
        description={`${rewarded} rewarded · rewards release only after the completed ride. — Active Hub: ${activeBranchName}`}
        actions={
          <span className="px-3 py-1 bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-xs rounded-full">
            📍 Hub: {activeBranchName}
          </span>
        }
      />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <div className="card mb-3 flex max-w-xs flex-col gap-1 p-4">
            <label htmlFor="ref-status" className="field-label">Status</label>
            <Select
              id="ref-status"
              placeholder="All"
              value={status}
              options={['SignedUp', 'QualifyingBooking', 'Paid', 'RideCompleted', 'Rewarded'].map((s) => ({ value: s, label: s }))}
              onChange={(v) => setStatus(v)}
            />
          </div>
          {isLoading ? (
            <Skeleton className="h-48 w-full" />
          ) : error ? (
            <ErrorState error={error} onRetry={() => void refetch()} />
          ) : (data ?? []).length === 0 ? (
            <EmptyState title="No referrals" description="Codes shared by customers land here." />
          ) : (
            <ul className="space-y-2">
              {data!.map((r) => (
                <li key={r._id} className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface p-3 text-sm">
                  <code className="font-mono font-bold">{r.code}</code>
                  <StatusBadge status={r.status} />
                  {(NEXT[r.status] ?? []).length > 0 && can('referrals.manage') && (
                    <span className="ml-auto flex gap-1">
                      {NEXT[r.status].map((to) => (
                        <Button key={to} variant="secondary" size="sm" disabled={isPending} onClick={() => advance({ id: r._id, to })}>
                          → {to}
                        </Button>
                      ))}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
        <Card>
          <CardTitle>Referral rules</CardTitle>
          <CardDescription>Points release at RideCompleted → Rewarded.</CardDescription>
          {can('referrals.manage') ? (
            <form
              className="mt-3 space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                saveConfig({
                  referrerPoints: Number(cfg.referrerPoints),
                  referredPoints: Number(cfg.referredPoints),
                  minimumBooking: Number(cfg.minimumBooking),
                });
              }}
            >
              {(['referrerPoints', 'referredPoints', 'minimumBooking'] as const).map((k) => (
                <div key={k}>
                  <label htmlFor={`rf-${k}`} className="field-label">{k}</label>
                  <Input id={`rf-${k}`} type="number" min={0} value={cfg[k]} onChange={(e) => setCfg((c) => ({ ...c, [k]: e.target.value }))} />
                </div>
              ))}
              <div className="flex justify-end">
                <Button type="submit" loading={saving}>Save rules</Button>
              </div>
            </form>
          ) : (
            <p className="mt-3 text-sm text-ink-mute">Only referral managers can change the rules.</p>
          )}
        </Card>
      </div>
    </div>
  );
}
