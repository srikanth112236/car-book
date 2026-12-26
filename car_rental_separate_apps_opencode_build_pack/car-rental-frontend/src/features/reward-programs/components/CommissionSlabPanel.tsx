import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiError } from '@/lib/api-client';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Textarea } from '@/shared/components/ui/Textarea';
import { useToast } from '@/shared/components/feedback/Toast';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import {
  SLAB_MODE_OPTIONS,
  newRewardAdminKey,
  rewardProgramAdminApi,
  superadminRewardProgramApi,
  validateCommissionSlabInput,
  type CommissionSlabConfig,
  type CommissionSlabConfigInput,
  type CommissionSlabMode,
  type CommissionSlabTier,
} from '../api/reward-programs.api';

type TierForm = { fromRide: string; toRide: string; ratePct: string };

const DEFAULT_TIERS: TierForm[] = [
  { fromRide: '1', toRide: '10', ratePct: '15' },
  { fromRide: '11', toRide: '15', ratePct: '12' },
  { fromRide: '16', toRide: '', ratePct: '10' },
];

function errorText(err: unknown): string {
  if (err instanceof ApiError) return `${err.code ? `${err.code}: ` : ''}${err.message}`;
  return err instanceof Error && err.message ? err.message : 'Request failed. Please try again.';
}

function tiersFromConfig(config: CommissionSlabConfig): TierForm[] {
  return config.slabs.map((slab) => ({
    fromRide: String(slab.fromRide),
    toRide: slab.toRide === null ? '' : String(slab.toRide),
    ratePct: String(slab.rateBps / 100),
  }));
}

function formatSlabTiers(slabs: CommissionSlabTier[]): string {
  return slabs
    .map((slab) => `${slab.fromRide}–${slab.toRide ?? '∞'} · ${slab.rateBps / 100}%`)
    .join('  |  ');
}

export function CommissionSlabPanel({
  scope,
  companyId,
}: {
  scope: 'admin' | 'superadmin';
  companyId: string;
}) {
  const toast = useToast();
  const [configs, setConfigs] = useState<CommissionSlabConfig[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<CommissionSlabMode>('marginal_per_ride');
  const [tiers, setTiers] = useState<TierForm[]>(DEFAULT_TIERS);
  const [effectiveFrom, setEffectiveFrom] = useState('');
  const [notes, setNotes] = useState('');
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [publishing, setPublishing] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const rows =
        scope === 'superadmin'
          ? await superadminRewardProgramApi.listSlabConfigs(companyId)
          : await rewardProgramAdminApi.listSlabConfigs();
      const filtered = (Array.isArray(rows) ? rows : []).filter(
        (row) => !companyId || row.companyId === companyId,
      );
      setConfigs(filtered);
      setError(null);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [scope, companyId]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadFromLatest = () => {
    const latest = configs.find((row) => row.active) ?? configs[0];
    if (!latest) {
      setMode('marginal_per_ride');
      setTiers(DEFAULT_TIERS);
      setNotes('');
      setEffectiveFrom('');
      return;
    }
    setMode(latest.mode);
    setTiers(tiersFromConfig(latest));
    setNotes(latest.notes ?? '');
    setEffectiveFrom('');
    setFormErrors({});
    toast(`Loaded v${latest.version} tiers into the editor`, 'info');
  };

  const updateTier = (index: number, key: keyof TierForm, value: string) => {
    setTiers((prev) => prev.map((tier, i) => (i === index ? { ...tier, [key]: value } : tier)));
  };

  const addTier = () => {
    setTiers((prev) => {
      const last = prev[prev.length - 1];
      const nextFrom = last?.toRide ? String(Number(last.toRide) + 1) : '';
      return [...prev, { fromRide: nextFrom, toRide: '', ratePct: '' }];
    });
  };

  const removeTier = (index: number) => {
    setTiers((prev) => prev.filter((_, i) => i !== index));
  };

  const publish = async (event: FormEvent) => {
    event.preventDefault();
    if (publishing) return;
    const input: CommissionSlabConfigInput = {
      mode,
      slabs: tiers.map((tier) => ({
        fromRide: Number(tier.fromRide),
        toRide: tier.toRide.trim() === '' ? null : Number(tier.toRide),
        rateBps: Math.round(Number(tier.ratePct) * 100),
      })),
      ...(effectiveFrom ? { effectiveFrom: new Date(effectiveFrom).toISOString() } : {}),
      ...(notes.trim() ? { notes: notes.trim() } : {}),
      active: true,
    };
    const validation = validateCommissionSlabInput(input);
    setFormErrors(validation.errors);
    if (!validation.ok || !validation.value) return;
    setPublishing(true);
    try {
      if (scope === 'superadmin') {
        await superadminRewardProgramApi.createSlabConfig(
          { ...validation.value, companyId },
          newRewardAdminKey('reward-slab'),
        );
      } else {
        await rewardProgramAdminApi.createSlabConfig(
          validation.value,
          newRewardAdminKey('reward-slab'),
        );
      }
      toast('New commission slab version published', 'ok');
      await load();
    } catch (err) {
      const message = errorText(err);
      setFormErrors({ slabs: message });
      toast(message, 'danger');
    } finally {
      setPublishing(false);
    }
  };

  const toggleActive = async (config: CommissionSlabConfig) => {
    if (togglingId) return;
    setTogglingId(config.configId);
    try {
      const nextActive = !config.active;
      if (scope === 'superadmin') {
        await superadminRewardProgramApi.updateSlabConfig(
          config.configId,
          { active: nextActive },
          newRewardAdminKey('reward-slab-toggle'),
        );
      } else {
        await rewardProgramAdminApi.updateSlabConfig(
          config.configId,
          { active: nextActive },
          newRewardAdminKey('reward-slab-toggle'),
        );
      }
      toast(`v${config.version} ${nextActive ? 'activated' : 'deactivated'}`, 'ok');
      await load();
    } catch (err) {
      toast(errorText(err), 'danger');
    } finally {
      setTogglingId(null);
    }
  };

  const latestVersion = configs[0]?.version ?? 0;

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]" data-testid="reward-slabs-panel">
      <Card className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle>Version history</CardTitle>
            <CardDescription>
              Each publish creates a new immutable version and deactivates the previous active one.
            </CardDescription>
          </div>
          <Button variant="secondary" size="sm" onClick={() => void load()} loading={loading}>
            Refresh
          </Button>
        </div>
        {error && (
          <p role="alert" className="rounded-md border border-danger/30 bg-rose-50 px-3 py-2 text-xs text-rose-800">
            {error}
          </p>
        )}
        {loading ? (
          <div className="space-y-2">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
          </div>
        ) : configs.length === 0 ? (
          <p className="rounded-lg border border-dashed border-line p-4 text-sm text-ink-soft">
            No commission slab config published yet. Publish the default tiers from the editor on the right.
          </p>
        ) : (
          <ul className="space-y-2">
            {configs.map((config) => (
              <li
                key={config.configId}
                className="rounded-xl border border-line p-3 text-xs"
                data-testid={`reward-slab-version-${config.version}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-ink">Version {config.version}</span>
                    <Badge tone={config.active ? 'ok' : 'neutral'}>
                      {config.active ? 'Active' : 'Inactive'}
                    </Badge>
                    <Badge tone="info">
                      {config.mode === 'marginal_per_ride' ? 'Marginal per ride' : 'Whole-day retroactive'}
                    </Badge>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={togglingId === config.configId}
                    onClick={() => void toggleActive(config)}
                    data-testid={`reward-slab-toggle-${config.version}`}
                  >
                    {config.active ? 'Deactivate' : 'Activate'}
                  </Button>
                </div>
                <p className="mt-2 font-mono text-[11px] text-ink-soft">{formatSlabTiers(config.slabs)}</p>
                <p className="mt-1 text-[11px] text-ink-mute">
                  Effective from {new Date(config.effectiveFrom).toLocaleString('en-IN')}
                  {config.effectiveTo ? ` · until ${new Date(config.effectiveTo).toLocaleString('en-IN')}` : ''}
                </p>
                {config.notes ? <p className="mt-1 text-[11px] text-ink-soft">{config.notes}</p> : null}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <form onSubmit={publish} className="space-y-4" data-testid="reward-slab-form">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <CardTitle>Publish version {latestVersion + 1}</CardTitle>
              <CardDescription>
                Locked v1 default: trips 1–10 = 15%, 11–15 = 12%, 16+ = 10% (marginal per trip, IST day).
              </CardDescription>
            </div>
            <Button type="button" variant="ghost" size="sm" onClick={loadFromLatest}>
              Load latest tiers
            </Button>
          </div>
          {formErrors.slabs && (
            <p role="alert" className="rounded-md border border-danger/30 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              {formErrors.slabs}
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="slab-mode" className="mb-1 block text-xs font-semibold text-ink">
                Slab mode
              </label>
              <Select
                id="slab-mode"
                value={mode}
                onChange={(value) => setMode(value as CommissionSlabMode)}
                options={SLAB_MODE_OPTIONS}
                disabled={publishing}
              />
            </div>
            <div>
              <label htmlFor="slab-effective-from" className="mb-1 block text-xs font-semibold text-ink">
                Effective from (optional, IST display)
              </label>
              <Input
                id="slab-effective-from"
                type="datetime-local"
                value={effectiveFrom}
                onChange={(event) => setEffectiveFrom(event.target.value)}
                error={formErrors.effectiveFrom}
                disabled={publishing}
              />
            </div>
          </div>
          <div className="space-y-2">
            <div className="grid grid-cols-[1fr_1fr_1fr_auto] gap-2 text-[11px] font-bold uppercase tracking-wide text-ink-mute">
              <span>From ride</span>
              <span>To ride (blank = ∞)</span>
              <span>Rate %</span>
              <span aria-hidden="true" />
            </div>
            {tiers.map((tier, index) => (
              <div key={index} className="grid grid-cols-[1fr_1fr_1fr_auto] items-start gap-2">
                <Input
                  aria-label={`Tier ${index + 1} from ride`}
                  type="number"
                  min={1}
                  value={tier.fromRide}
                  onChange={(event) => updateTier(index, 'fromRide', event.target.value)}
                  disabled={publishing}
                />
                <Input
                  aria-label={`Tier ${index + 1} to ride`}
                  type="number"
                  min={1}
                  value={tier.toRide}
                  placeholder="∞"
                  onChange={(event) => updateTier(index, 'toRide', event.target.value)}
                  disabled={publishing}
                />
                <Input
                  aria-label={`Tier ${index + 1} rate percent`}
                  type="number"
                  min={0}
                  max={100}
                  step="0.01"
                  value={tier.ratePct}
                  onChange={(event) => updateTier(index, 'ratePct', event.target.value)}
                  disabled={publishing}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => removeTier(index)}
                  disabled={publishing || tiers.length <= 1}
                  aria-label={`Remove tier ${index + 1}`}
                >
                  Remove
                </Button>
              </div>
            ))}
            <Button type="button" variant="secondary" size="sm" onClick={addTier} disabled={publishing}>
              Add tier
            </Button>
          </div>
          <div>
            <label htmlFor="slab-notes" className="mb-1 block text-xs font-semibold text-ink">
              Notes (optional)
            </label>
            <Textarea
              id="slab-notes"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              maxLength={300}
              disabled={publishing}
            />
          </div>
          <div className="flex items-center justify-between border-t border-line pt-3">
            <span className="text-[10px] text-ink-mute">Publishing creates a new version (audited).</span>
            <Button type="submit" loading={publishing} data-testid="reward-slab-publish">
              Publish new version
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
