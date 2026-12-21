import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiError } from '@/lib/api-client';
import {
  newRidesConfigIdempotencyKey,
  ridesConfigApi,
  type RideRateCardUpsertPayload,
  type RideRateCardView,
} from '../api/rides-config.api';
import { formatRidePaise } from '../api/rides-ops.api';
import {
  formatBpsPercent,
  paiseToRupeeInput,
  parseRupeesToPaise,
} from '../lib/rides-admin-view';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Input } from '@/shared/components/ui/Input';

const VEHICLE_CLASSES = ['BIKE', 'AUTO', 'CAB_MINI', 'CAB_PRIME', 'CAB_SUV'];
const TIERS = ['', 'tier_1', 'tier_2', 'tier_3'];

function errorText(err: unknown): string {
  if (err instanceof ApiError) return `${err.code ? `${err.code}: ` : ''}${err.message}`;
  return err instanceof Error && err.message ? err.message : 'Request failed. Please try again.';
}

interface RateFormState {
  rateCardId: string;
  zoneId: string;
  cityTier: string;
  vehicleClass: string;
  effectiveFrom: string;
  effectiveTo: string;
  baseFareRupees: string;
  includedKm: string;
  perKmRupees: string;
  perMinRupees: string;
  minFareRupees: string;
  waitingFreeMinutes: string;
  waitingPerMinRupees: string;
  freePickupKm: string;
  pickupPerKmRupees: string;
  platformFeeRupees: string;
  taxPct: string;
  active: boolean;
}

const EMPTY_FORM: RateFormState = {
  rateCardId: '',
  zoneId: '',
  cityTier: '',
  vehicleClass: 'BIKE',
  effectiveFrom: '',
  effectiveTo: '',
  baseFareRupees: '',
  includedKm: '',
  perKmRupees: '',
  perMinRupees: '',
  minFareRupees: '',
  waitingFreeMinutes: '',
  waitingPerMinRupees: '',
  freePickupKm: '',
  pickupPerKmRupees: '',
  platformFeeRupees: '',
  taxPct: '',
  active: true,
};

function cardToForm(card: RideRateCardView): RateFormState {
  return {
    rateCardId: card.rateCardId,
    zoneId: card.zoneId ?? '',
    cityTier: card.cityTier ?? '',
    vehicleClass: card.vehicleClass ?? 'BIKE',
    effectiveFrom: '',
    effectiveTo: '',
    baseFareRupees: paiseToRupeeInput(card.baseFarePaise),
    includedKm: card.includedKm !== undefined ? String(card.includedKm) : '',
    perKmRupees: paiseToRupeeInput(card.perKmPaise),
    perMinRupees: paiseToRupeeInput(card.perMinPaise ?? 0),
    minFareRupees: paiseToRupeeInput(card.minFarePaise),
    waitingFreeMinutes: card.waitingFreeMinutes !== undefined ? String(card.waitingFreeMinutes) : '',
    waitingPerMinRupees: paiseToRupeeInput(card.waitingPerMinPaise ?? 0),
    freePickupKm: card.freePickupKm !== undefined ? String(card.freePickupKm) : '',
    pickupPerKmRupees: paiseToRupeeInput(card.pickupPerKmPaise ?? 0),
    platformFeeRupees: paiseToRupeeInput(card.platformFeePaise ?? 300),
    taxPct: card.taxPct !== undefined ? String(card.taxPct) : '',
    active: true,
  };
}

/**
 * Local Rides rate-card config screen (Phase 7.3): list versioned rate cards
 * in paise, create a new card or next pricing version (POST with
 * Idempotency-Key), and toggle lifecycle active (PATCH lifecycle only). Price
 * fields are entered in rupees and converted exactly to integer paise.
 */
export function RidesRateCardsPage() {
  const [cards, setCards] = useState<RideRateCardView[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [form, setForm] = useState<RateFormState>(EMPTY_FORM);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const next = await ridesConfigApi.listRateCards();
      setCards(Array.isArray(next) ? next : []);
      setError(null);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setRefreshing(false);
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const patchForm = (patch: Partial<RateFormState>) => setForm((current) => ({ ...current, ...patch }));

  const resetForm = () => {
    setForm(EMPTY_FORM);
    setError(null);
    setNotice(null);
  };

  const loadCardForNextVersion = (card: RideRateCardView) => {
    setForm(cardToForm(card));
    setError(null);
    setNotice(`Loaded ${card.rateCardId} v${card.version}. POST will create version ${card.version + 1} with a fresh effective window.`);
  };

  const parseOptionalMoney = (value: string, label: string): { ok: true; paise?: number } | { ok: false; error: string } => {
    const text = value.trim();
    if (!text) return { ok: true };
    const paise = parseRupeesToPaise(text);
    if (paise === null) return { ok: false, error: `${label} must be a valid non-negative rupee amount (up to 2 decimals)` };
    return { ok: true, paise };
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    const base = parseOptionalMoney(form.baseFareRupees, 'Base fare');
    if (!base.ok) { setError(base.error); return; }
    if (base.paise === undefined) { setError('Base fare is required'); return; }
    const perKm = parseOptionalMoney(form.perKmRupees, 'Per km charge');
    if (!perKm.ok) { setError(perKm.error); return; }
    if (perKm.paise === undefined) { setError('Per km charge is required'); return; }
    const minFare = parseOptionalMoney(form.minFareRupees, 'Minimum fare');
    if (!minFare.ok) { setError(minFare.error); return; }
    if (minFare.paise === undefined) { setError('Minimum fare is required'); return; }
    const perMin = parseOptionalMoney(form.perMinRupees, 'Per minute charge');
    if (!perMin.ok) { setError(perMin.error); return; }
    const waitingPerMin = parseOptionalMoney(form.waitingPerMinRupees, 'Waiting per minute');
    if (!waitingPerMin.ok) { setError(waitingPerMin.error); return; }
    const pickupPerKm = parseOptionalMoney(form.pickupPerKmRupees, 'Pickup per km');
    if (!pickupPerKm.ok) { setError(pickupPerKm.error); return; }
    const platformFee = parseOptionalMoney(form.platformFeeRupees, 'Platform fee');
    if (!platformFee.ok) { setError(platformFee.error); return; }

    const numeric = (text: string, label: string, min: number): { ok: true; value?: number } | { ok: false; error: string } => {
      const trimmed = text.trim();
      if (!trimmed) return { ok: true };
      const value = Number(trimmed);
      if (!Number.isFinite(value) || value < min) return { ok: false, error: `${label} must be a number >= ${min}` };
      return { ok: true, value };
    };
    const includedKm = numeric(form.includedKm, 'Included km', 0);
    if (!includedKm.ok) { setError(includedKm.error); return; }
    const waitingFree = numeric(form.waitingFreeMinutes, 'Waiting free minutes', 0);
    if (!waitingFree.ok) { setError(waitingFree.error); return; }
    const freePickup = numeric(form.freePickupKm, 'Free pickup km', 0);
    if (!freePickup.ok) { setError(freePickup.error); return; }
    const taxPct = numeric(form.taxPct, 'Tax percent', 0);
    if (!taxPct.ok) { setError(taxPct.error); return; }
    if (taxPct.value !== undefined && taxPct.value > 100) {
      setError('Tax percent must be 0-100');
      return;
    }

    const isNextVersion = form.rateCardId.trim().length > 0;
    if (!isNextVersion) {
      if (!form.zoneId.trim() && !form.cityTier.trim()) {
        setError('Provide a zoneId or choose a cityTier for a new rate card');
        return;
      }
    }
    const payload: RideRateCardUpsertPayload = {
      baseFarePaise: base.paise,
      perKmPaise: perKm.paise,
      minFarePaise: minFare.paise,
      active: form.active,
      ...(isNextVersion ? { rateCardId: form.rateCardId.trim() } : {}),
      ...(form.zoneId.trim() ? { zoneId: form.zoneId.trim() } : {}),
      ...(!isNextVersion && form.cityTier.trim() ? { cityTier: form.cityTier.trim() } : {}),
      ...(!isNextVersion || form.vehicleClass.trim() ? { vehicleClass: form.vehicleClass.trim() } : {}),
      ...(form.effectiveFrom.trim() ? { effectiveFrom: form.effectiveFrom.trim() } : {}),
      ...(form.effectiveTo.trim() ? { effectiveTo: form.effectiveTo.trim() } : {}),
      ...(perMin.paise !== undefined ? { perMinPaise: perMin.paise } : {}),
      ...(includedKm.value !== undefined ? { includedKm: includedKm.value } : {}),
      ...(waitingFree.value !== undefined ? { waitingFreeMinutes: waitingFree.value } : {}),
      ...(waitingPerMin.paise !== undefined ? { waitingPerMinPaise: waitingPerMin.paise } : {}),
      ...(freePickup.value !== undefined ? { freePickupKm: freePickup.value } : {}),
      ...(pickupPerKm.paise !== undefined ? { pickupPerKmPaise: pickupPerKm.paise } : {}),
      ...(platformFee.paise !== undefined ? { platformFeePaise: platformFee.paise } : {}),
      ...(taxPct.value !== undefined ? { taxPct: taxPct.value } : {}),
    };

    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await ridesConfigApi.createRateCard(
        payload,
        newRidesConfigIdempotencyKey('rides-rate-card'),
      );
      setNotice(
        `Saved rate card ${saved.rateCardId} v${saved.version} (${saved.vehicleClass}) at ${formatRidePaise(saved.baseFarePaise)} base / ${formatRidePaise(saved.perKmPaise)} per km.`,
      );
      setForm(EMPTY_FORM);
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSubmitting(false);
    }
  };

  const toggleActive = async (card: RideRateCardView) => {
    if (togglingId) return;
    setTogglingId(`${card.rateCardId}@${card.version}`);
    setError(null);
    setNotice(null);
    try {
      const saved = await ridesConfigApi.updateRateCard(
        card.rateCardId,
        { active: !card.active },
        newRidesConfigIdempotencyKey('rides-rate-card-lifecycle'),
        card.version,
      );
      setNotice(
        `Rate card ${saved.rateCardId} v${saved.version} is now ${saved.active ? 'active' : 'inactive'}. Lifecycle change only; pricing versions are immutable.`,
      );
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setTogglingId(null);
    }
  };

  return (
    <div data-testid="rides-rate-cards-page" className="space-y-4">
      <PageHeader
        title="Rides rate cards"
        description="Versioned zone/tier rate cards in integer paise. Price changes create a new version (POST with current rateCardId); PATCH only toggles lifecycle active/effective window."
        actions={
          <div className="flex gap-2">
            <Button variant="secondary" onClick={resetForm} data-testid="rides-ratecards-new">
              New rate card
            </Button>
            <Button variant="secondary" loading={refreshing} onClick={() => void load()} data-testid="rides-rate-cards-refresh">
              Refresh
            </Button>
          </div>
        }
      />

      {error ? (
        <p role="alert" data-testid="rides-rate-cards-error" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" data-testid="rides-rate-cards-notice" className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {notice}
        </p>
      ) : null}

      <Card data-testid="rides-rate-cards-list">
        <CardTitle>Rate card versions</CardTitle>
        <CardDescription>{cards.length} rate card version{cards.length === 1 ? '' : 's'} (latest version first per card; tenant scoped).</CardDescription>
        {loading ? (
          <p className="mt-2 text-sm text-ink-soft">Loading rate cards...</p>
        ) : cards.length === 0 ? (
          <p data-testid="rides-rate-cards-empty" className="mt-2 text-sm text-ink-soft">No ride rate cards configured yet.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="min-w-full text-left text-xs">
              <thead className="uppercase tracking-wide text-ink-mute">
                <tr>
                  <th className="py-2 pr-3">Rate card</th>
                  <th className="py-2 pr-3">Scope</th>
                  <th className="py-2 pr-3">Class</th>
                  <th className="py-2 pr-3">Base / incl / km / min</th>
                  <th className="py-2 pr-3">Time / waiting</th>
                  <th className="py-2 pr-3">Pickup comp</th>
                  <th className="py-2 pr-3">Fee / tax</th>
                  <th className="py-2 pr-3">Active</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {cards.map((card) => {
                  const key = `${card.rateCardId}-v${card.version}`;
                  return (
                    <tr key={key} data-testid={`rides-ratecard-row-${card.rateCardId}-v${card.version}`} className="border-t border-line/60">
                      <td className="py-2 pr-3">
                        <div className="font-mono font-semibold">{card.rateCardId}</div>
                        <div className="text-[10px] text-ink-soft">v{card.version}</div>
                      </td>
                      <td className="py-2 pr-3">{card.zoneId ? `zone ${card.zoneId}` : card.cityTier ?? 'n/a'}</td>
                      <td className="py-2 pr-3">{card.vehicleClass}</td>
                      <td className="py-2 pr-3">
                        {formatRidePaise(card.baseFarePaise)} / {card.includedKm ?? 0} km / {formatRidePaise(card.perKmPaise)} / min {formatRidePaise(card.minFarePaise)}
                      </td>
                      <td className="py-2 pr-3">
                        {formatRidePaise(card.perMinPaise ?? 0)}/min; waiting free {card.waitingFreeMinutes ?? 0} min at {formatRidePaise(card.waitingPerMinPaise ?? 0)}/min
                      </td>
                      <td className="py-2 pr-3">
                        free {card.freePickupKm ?? 0} km then {formatRidePaise(card.pickupPerKmPaise ?? 0)}/km
                      </td>
                      <td className="py-2 pr-3">
                        fee {formatRidePaise(card.platformFeePaise ?? 0)}; tax {card.taxPct ?? 0}%; night {formatBpsPercent(card.nightMultiplierBps ?? 10000)}
                      </td>
                      <td className="py-2 pr-3">
                        <Badge tone={card.active ? 'ok' : 'neutral'}>{card.active ? 'active' : 'inactive'}</Badge>
                      </td>
                      <td className="py-2 text-right">
                        <div className="flex justify-end gap-1.5">
                          <Button size="sm" variant="secondary" onClick={() => loadCardForNextVersion(card)} data-testid={`rides-ratecard-use-${card.rateCardId}-v${card.version}`}>
                            Next version
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            loading={togglingId === `${card.rateCardId}@${card.version}`}
                            onClick={() => void toggleActive(card)}
                            data-testid={`rides-ratecard-toggle-${card.rateCardId}-v${card.version}`}
                          >
                            {card.active ? 'Deactivate' : 'Activate'}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card data-testid="rides-ratecard-form">
        <CardTitle>{form.rateCardId.trim() ? `Create next version of ${form.rateCardId.trim()}` : 'Create rate card'}</CardTitle>
        <CardDescription>
          Pricing amounts are entered in rupees and converted exactly to integer paise. Money/state mutations send Idempotency-Key.
        </CardDescription>
        <form onSubmit={onSubmit} className="mt-3 space-y-3">
          <div className="grid gap-2 md:grid-cols-4">
            <label className="text-xs font-semibold text-ink-soft">
              Existing rateCardId (optional; blank = new card)
              <Input data-testid="rides-ratecard-existing-id" value={form.rateCardId} onChange={(event) => patchForm({ rateCardId: event.target.value })} placeholder="rc_..." />
            </label>
            <label className="text-xs font-semibold text-ink-soft">
              Zone ID (or city tier)
              <Input data-testid="rides-ratecard-zone-id" value={form.zoneId} onChange={(event) => patchForm({ zoneId: event.target.value })} placeholder="zone_a" />
            </label>
            <label className="text-xs font-semibold text-ink-soft">
              City tier (new card when no zone)
              <select
                data-testid="rides-ratecard-city-tier"
                value={form.cityTier}
                onChange={(event) => patchForm({ cityTier: event.target.value })}
                className="mt-1 block h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm"
              >
                {TIERS.map((tier) => <option key={tier || 'none'} value={tier}>{tier || 'none'}</option>)}
              </select>
            </label>
            <label className="text-xs font-semibold text-ink-soft">
              Vehicle class
              <select
                data-testid="rides-ratecard-vehicle-class"
                value={form.vehicleClass}
                onChange={(event) => patchForm({ vehicleClass: event.target.value })}
                className="mt-1 block h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm"
              >
                {VEHICLE_CLASSES.map((klass) => <option key={klass} value={klass}>{klass}</option>)}
              </select>
            </label>
          </div>
          <div className="grid gap-2 md:grid-cols-4">
            <label className="text-xs font-semibold text-ink-soft">
              Effective from (ISO optional)
              <Input data-testid="rides-ratecard-effective-from" value={form.effectiveFrom} onChange={(event) => patchForm({ effectiveFrom: event.target.value })} placeholder="2026-12-21T00:00:00.000Z" />
            </label>
            <label className="text-xs font-semibold text-ink-soft">
              Effective to (ISO optional)
              <Input data-testid="rides-ratecard-effective-to" value={form.effectiveTo} onChange={(event) => patchForm({ effectiveTo: event.target.value })} placeholder="2027-01-01T00:00:00.000Z" />
            </label>
            <label className="text-xs font-semibold text-ink-soft">
              Base fare (₹)
              <Input data-testid="rides-ratecard-base-fare" value={form.baseFareRupees} onChange={(event) => patchForm({ baseFareRupees: event.target.value })} inputMode="decimal" placeholder="30" />
            </label>
            <label className="text-xs font-semibold text-ink-soft">
              Minimum fare (₹)
              <Input data-testid="rides-ratecard-min-fare" value={form.minFareRupees} onChange={(event) => patchForm({ minFareRupees: event.target.value })} inputMode="decimal" placeholder="40" />
            </label>
          </div>
          <div className="grid gap-2 md:grid-cols-4">
            <label className="text-xs font-semibold text-ink-soft">
              Included km
              <Input data-testid="rides-ratecard-included-km" value={form.includedKm} onChange={(event) => patchForm({ includedKm: event.target.value })} inputMode="decimal" placeholder="2" />
            </label>
            <label className="text-xs font-semibold text-ink-soft">
              Per km (₹)
              <Input data-testid="rides-ratecard-per-km" value={form.perKmRupees} onChange={(event) => patchForm({ perKmRupees: event.target.value })} inputMode="decimal" placeholder="12" />
            </label>
            <label className="text-xs font-semibold text-ink-soft">
              Per minute (₹)
              <Input data-testid="rides-ratecard-per-min" value={form.perMinRupees} onChange={(event) => patchForm({ perMinRupees: event.target.value })} inputMode="decimal" placeholder="1" />
            </label>
            <label className="text-xs font-semibold text-ink-soft">
              Platform fee (₹)
              <Input data-testid="rides-ratecard-platform-fee" value={form.platformFeeRupees} onChange={(event) => patchForm({ platformFeeRupees: event.target.value })} inputMode="decimal" placeholder="3" />
            </label>
          </div>
          <div className="grid gap-2 md:grid-cols-5">
            <label className="text-xs font-semibold text-ink-soft">
              Waiting free (min)
              <Input data-testid="rides-ratecard-waiting-free" value={form.waitingFreeMinutes} onChange={(event) => patchForm({ waitingFreeMinutes: event.target.value })} inputMode="decimal" placeholder="5" />
            </label>
            <label className="text-xs font-semibold text-ink-soft">
              Waiting / min (₹)
              <Input data-testid="rides-ratecard-waiting-per-min" value={form.waitingPerMinRupees} onChange={(event) => patchForm({ waitingPerMinRupees: event.target.value })} inputMode="decimal" placeholder="2" />
            </label>
            <label className="text-xs font-semibold text-ink-soft">
              Free pickup km
              <Input data-testid="rides-ratecard-free-pickup-km" value={form.freePickupKm} onChange={(event) => patchForm({ freePickupKm: event.target.value })} inputMode="decimal" placeholder="2" />
            </label>
            <label className="text-xs font-semibold text-ink-soft">
              Pickup / km (₹)
              <Input data-testid="rides-ratecard-pickup-per-km" value={form.pickupPerKmRupees} onChange={(event) => patchForm({ pickupPerKmRupees: event.target.value })} inputMode="decimal" placeholder="8" />
            </label>
            <label className="text-xs font-semibold text-ink-soft">
              Tax percent
              <Input data-testid="rides-ratecard-tax-pct" value={form.taxPct} onChange={(event) => patchForm({ taxPct: event.target.value })} inputMode="decimal" placeholder="5" />
            </label>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-ink-soft">
            <input type="checkbox" data-testid="rides-ratecard-active" checked={form.active} onChange={(event) => patchForm({ active: event.target.checked })} />
            Active
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={submitting} data-testid="rides-ratecard-submit">
              {form.rateCardId.trim() ? 'Create next version' : 'Create rate card'}
            </Button>
            <Button type="button" variant="secondary" onClick={resetForm} data-testid="rides-ratecard-reset">
              Reset form
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
