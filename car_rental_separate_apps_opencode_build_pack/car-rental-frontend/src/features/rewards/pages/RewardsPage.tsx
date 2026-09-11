import { useState, useMemo } from 'react';
import { useCan } from '@/app/permissions';
import { useAdjustPoints, useEarnPoints, useRewardBalance, useSaveRewardConfig } from '@/features/rewards/hooks/useRewards';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { StatusBadge } from '@/shared/components/ui/Badge';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { inr } from '@/lib/format';

import { useBranchStore } from '@/app/branch-store';

export function RewardsPage() {
  const can = useCan();
  const { activeBranchId, activeBranchName, activeCity } = useBranchStore();
  const [customerId, setCustomerId] = useState('');
  const [lookup, setLookup] = useState('');
  const { data: balance } = useRewardBalance(lookup, Boolean(lookup) && can('rewards.view'));
  const { mutate: earn, isPending: earning } = useEarnPoints();
  const { mutate: adjust, isPending: adjusting } = useAdjustPoints();
  const { mutate: saveConfig, isPending: saving } = useSaveRewardConfig();
  const [earnAmt, setEarnAmt] = useState('');
  const [adjPts, setAdjPts] = useState('');
  const [cfg, setCfg] = useState({ spendRequired: '100', pointsEarned: '10', valuePerUnit: '0.5', maxRedemptionPct: '30' });

  const displayBalance = balance || null;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Rewards & Loyalty Points Engine"
        description={`Points, ledgers and earning rules — Active Hub: ${activeBranchName}`}
        actions={
          <span className="px-3 py-1 bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-xs rounded-full">
            📍 Hub: {activeBranchName}
          </span>
        }
      />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card>
          <CardTitle>Customer account</CardTitle>
          <CardDescription>Paste a customer ID to inspect and manage points.</CardDescription>
          <form
            className="mt-3 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              setLookup(customerId.trim());
            }}
          >
            <Input aria-label="Customer ID" value={customerId} onChange={(e) => setCustomerId(e.target.value)} placeholder="Customer ID" />
            <Button type="submit" variant="secondary">Look up</Button>
          </form>
          {displayBalance && (
            <div className="mt-4 space-y-3">
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl mb-2">
                <div className="text-xs font-bold text-amber-900">📍 Customer Rewards Ledger: {lookup}</div>
              </div>
              <p className="text-3xl font-bold">{displayBalance.currentBalance} pts</p>
              <p className="text-sm text-ink-soft">Earned {displayBalance.lifetimeEarned} · Redeemed {displayBalance.lifetimeRedeemed}</p>
              {can('rewards.manage') && (
                <>
                  <div className="flex flex-wrap items-end gap-2">
                    <div>
                      <label htmlFor="rw-earn" className="field-label">Spend (₹) → issue points</label>
                      <Input id="rw-earn" type="number" min={0} value={earnAmt} onChange={(e) => setEarnAmt(e.target.value)} />
                    </div>
                    <Button disabled={earning || !earnAmt} onClick={() => earn({ customerId: lookup, amount: Number(earnAmt) })}>
                      Issue
                    </Button>
                  </div>
                  <div className="flex flex-wrap items-end gap-2">
                    <div>
                      <label htmlFor="rw-adj" className="field-label">Adjust (+/− points)</label>
                      <Input id="rw-adj" type="number" value={adjPts} onChange={(e) => setAdjPts(e.target.value)} />
                    </div>
                    <Button variant="secondary" disabled={adjusting || !adjPts} onClick={() => adjust({ customerId: lookup, points: Number(adjPts), description: 'Manual adjustment' })}>
                      Adjust
                    </Button>
                  </div>
                </>
              )}
              <ul className="space-y-1.5">
                {displayBalance.recent.map((t: any) => (
                  <li key={t._id} className="flex items-center gap-2 text-sm">
                    <StatusBadge status={t.type.replace(/_/g, ' ')} />
                    <span className="font-semibold">{t.points > 0 ? '+' : ''}{t.points}</span>
                    {t.description && <span className="truncate text-ink-mute">{t.description}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
        <Card>
          <CardTitle>Earning rules</CardTitle>
          <CardDescription>₹100 = 10 pts, 100 pts = ₹50, max 30% by default.</CardDescription>
          {can('rewards.manage') ? (
            <form
              className="mt-3 grid grid-cols-2 gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                saveConfig({
                  spendRequired: Number(cfg.spendRequired),
                  pointsEarned: Number(cfg.pointsEarned),
                  valuePerUnit: Number(cfg.valuePerUnit),
                  maxRedemptionPct: Number(cfg.maxRedemptionPct),
                });
              }}
            >
              {(['spendRequired', 'pointsEarned', 'valuePerUnit', 'maxRedemptionPct'] as const).map((k) => (
                <div key={k}>
                  <label htmlFor={`rw-${k}`} className="field-label">{k}</label>
                  <Input id={`rw-${k}`} type="number" min={0} value={cfg[k]} onChange={(e) => setCfg((c) => ({ ...c, [k]: e.target.value }))} />
                </div>
              ))}
              <div className="col-span-2 flex justify-end">
                <Button type="submit" loading={saving}>Save rules</Button>
              </div>
            </form>
          ) : (
            <p className="mt-3 text-sm text-ink-mute">Only rewards managers can change the rules.</p>
          )}
          <p className="mt-3 text-xs text-ink-mute">
            Redemption value at {inr(Number(cfg.valuePerUnit))}/pt · capped at {cfg.maxRedemptionPct}% of any booking.
          </p>
        </Card>
      </div>
    </div>
  );
}
