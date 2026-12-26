import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiError } from '@/lib/api-client';
import {
  newRidesConfigIdempotencyKey,
  ridesConfigApi,
  validateRideZoneCreatePayload,
  type RideZoneUpsertPayload,
  type RideZoneView,
} from '../api/rides-config.api';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Input } from '@/shared/components/ui/Input';

const VEHICLE_CLASSES = ['BIKE', 'AUTO', 'CAB_MINI', 'CAB_PRIME', 'CAB_SUV'];
const PAYMENT_METHODS = ['online', 'company_qr', 'cash'];
const TIERS = ['tier_1', 'tier_2', 'tier_3'];

function errorText(err: unknown): string {
  if (err instanceof ApiError) return `${err.code ? `${err.code}: ` : ''}${err.message}`;
  return err instanceof Error && err.message ? err.message : 'Request failed. Please try again.';
}

function parseList(text: string): string[] {
  return [...new Set(String(text ?? '').split(/[\s,;]+/).map((part) => part.trim()).filter(Boolean))];
}

interface ZoneFormState {
  name: string;
  city: string;
  tier: string;
  pincodesText: string;
  maxRoadKm: string;
  enabledVehicleClasses: string[];
  paymentMethods: string[];
  fallbackDistanceAllowed: boolean;
  active: boolean;
  launchConfigText: string;
}

const EMPTY_FORM: ZoneFormState = {
  name: '',
  city: '',
  tier: 'tier_1',
  pincodesText: '',
  maxRoadKm: '',
  enabledVehicleClasses: ['BIKE', 'AUTO'],
  paymentMethods: ['online', 'company_qr'],
  fallbackDistanceAllowed: false,
  active: true,
  launchConfigText: '',
};

function zoneToForm(zone: RideZoneView): ZoneFormState {
  return {
    name: zone.name ?? '',
    city: zone.city ?? '',
    tier: zone.tier ?? 'tier_1',
    pincodesText: (zone.pincodes ?? []).join(', '),
    maxRoadKm: zone.maxRoadKm !== undefined ? String(zone.maxRoadKm) : '',
    enabledVehicleClasses: Array.isArray(zone.enabledVehicleClasses) ? [...zone.enabledVehicleClasses] : [],
    paymentMethods: Array.isArray(zone.paymentMethods) ? [...zone.paymentMethods] : [],
    fallbackDistanceAllowed: zone.fallbackDistanceAllowed === true,
    active: zone.active === true,
    launchConfigText: zone.launchConfig ? JSON.stringify(zone.launchConfig, null, 2) : '',
  };
}

/**
 * Local Rides zone capability config screen (Phase 7.3): list/create/update
 * zone coverage (pincodes, classes, payment methods, road cap, fallback,
 * launch config JSON, active) via audited admin zone CRUD with Idempotency-Key.
 */
export function RidesZonesPage() {
  const [zones, setZones] = useState<RideZoneView[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editingZoneId, setEditingZoneId] = useState<string | null>(null);
  const [form, setForm] = useState<ZoneFormState>(EMPTY_FORM);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const next = await ridesConfigApi.listZones();
      setZones(Array.isArray(next) ? next : []);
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

  const patchForm = (patch: Partial<ZoneFormState>) => setForm((current) => ({ ...current, ...patch }));

  const resetForm = () => {
    setEditingZoneId(null);
    setForm(EMPTY_FORM);
    setError(null);
    setNotice(null);
  };

  const onEdit = (zone: RideZoneView) => {
    setEditingZoneId(zone.zoneId);
    setForm(zoneToForm(zone));
    setError(null);
    setNotice(null);
  };

  const onToggleActive = async (zone: RideZoneView) => {
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      await ridesConfigApi.updateZone(
        zone.zoneId,
        { active: !zone.active },
        newRidesConfigIdempotencyKey(),
      );
      setNotice(`${zone.name} is now ${!zone.active ? 'active' : 'inactive'}.`);
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSubmitting(false);
    }
  };

  const toggleClass = (klass: string) => {
    setForm((current) => ({
      ...current,
      enabledVehicleClasses: current.enabledVehicleClasses.includes(klass)
        ? current.enabledVehicleClasses.filter((entry) => entry !== klass)
        : [...current.enabledVehicleClasses, klass],
    }));
  };

  const togglePayment = (method: string) => {
    setForm((current) => ({
      ...current,
      paymentMethods: current.paymentMethods.includes(method)
        ? current.paymentMethods.filter((entry) => entry !== method)
        : [...current.paymentMethods, method],
    }));
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    let launchConfig: Record<string, any> | undefined;
    const launchText = form.launchConfigText.trim();
    if (launchText) {
      try {
        const parsed = JSON.parse(launchText);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          setError('Launch config must be a JSON object');
          return;
        }
        launchConfig = parsed;
      } catch {
        setError('Launch config must be valid JSON');
        return;
      }
    }
    const maxRoadKm = form.maxRoadKm.trim() ? Number(form.maxRoadKm.trim()) : undefined;
    if (maxRoadKm !== undefined && (!Number.isFinite(maxRoadKm) || maxRoadKm < 1)) {
      setError('Max road km must be a number >= 1');
      return;
    }
    const payload: RideZoneUpsertPayload = {
      name: form.name.trim(),
      city: form.city.trim(),
      tier: form.tier,
      pincodes: parseList(form.pincodesText),
      enabledVehicleClasses: form.enabledVehicleClasses,
      paymentMethods: form.paymentMethods,
      ...(maxRoadKm !== undefined ? { maxRoadKm } : {}),
      fallbackDistanceAllowed: form.fallbackDistanceAllowed,
      active: form.active,
      ...(launchConfig ? { launchConfig } : {}),
    };
    const validation = validateRideZoneCreatePayload(payload);
    if (!validation.ok) {
      setError(validation.error ?? 'Invalid zone payload');
      return;
    }
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const saved = editingZoneId
        ? await ridesConfigApi.updateZone(
            editingZoneId,
            payload,
            newRidesConfigIdempotencyKey('rides-zone-update'),
          )
        : await ridesConfigApi.createZone(
            payload,
            newRidesConfigIdempotencyKey('rides-zone-create'),
          );
      setNotice(
        editingZoneId
          ? `Updated zone ${saved.zoneId} (${saved.name}). Audited zone change recorded.`
          : `Created zone ${saved.zoneId} (${saved.name}).`,
      );
      setEditingZoneId(null);
      setForm(EMPTY_FORM);
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div data-testid="rides-zones-page" className="space-y-4">
      <PageHeader
        title="Rides zones"
        description="Zone capability configuration: pincodes, enabled vehicle classes, payment methods, max road km, fallback distance permission, launch config and active state. Creates/updates are audited and idempotent."
        actions={
          <div className="flex gap-2">
            <Button variant="secondary" onClick={resetForm} data-testid="rides-zones-new">
              New zone
            </Button>
            <Button variant="secondary" loading={refreshing} onClick={() => void load()} data-testid="rides-zones-refresh">
              Refresh
            </Button>
          </div>
        }
      />

      {error ? (
        <p role="alert" data-testid="rides-zones-error" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" data-testid="rides-zones-notice" className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {notice}
        </p>
      ) : null}

      <Card data-testid="rides-zones-list">
        <CardTitle>Configured zones</CardTitle>
        <CardDescription>{zones.length} zone{zones.length === 1 ? '' : 's'} (tenant scoped; active zone pincode/polygon overlaps are rejected by the server).</CardDescription>
        {loading ? (
          <p className="mt-2 text-sm text-ink-soft">Loading ride zones...</p>
        ) : zones.length === 0 ? (
          <p data-testid="rides-zones-empty" className="mt-2 text-sm text-ink-soft">No ride zones configured yet.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="min-w-full text-left text-xs">
              <thead className="uppercase tracking-wide text-ink-mute">
                <tr>
                  <th className="py-2 pr-3">Zone</th>
                  <th className="py-2 pr-3">City / tier</th>
                  <th className="py-2 pr-3">Pincodes</th>
                  <th className="py-2 pr-3">Classes</th>
                  <th className="py-2 pr-3">Payments</th>
                  <th className="py-2 pr-3">Road cap / fallback</th>
                  <th className="py-2 pr-3">Launch mode</th>
                  <th className="py-2 pr-3">Active</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {zones.map((zone) => (
                  <tr key={zone.zoneId} data-testid={`rides-zone-row-${zone.zoneId}`} className="border-t border-line/60">
                    <td className="py-2 pr-3">
                      <div className="font-semibold text-ink">{zone.name}</div>
                      <div className="font-mono text-[10px] text-ink-soft">{zone.zoneId}</div>
                    </td>
                    <td className="py-2 pr-3">{zone.city} / {zone.tier}</td>
                    <td className="py-2 pr-3 font-mono">{(zone.pincodes ?? []).slice(0, 4).join(', ')}{(zone.pincodes ?? []).length > 4 ? ` +${(zone.pincodes ?? []).length - 4}` : ''}</td>
                    <td className="py-2 pr-3">{(zone.enabledVehicleClasses ?? []).join(', ')}</td>
                    <td className="py-2 pr-3">{(zone.paymentMethods ?? []).join(', ')}</td>
                    <td className="py-2 pr-3">{zone.maxRoadKm ?? 'n/a'} km / fallback {zone.fallbackDistanceAllowed ? 'allowed' : 'off'}</td>
                    <td className="py-2 pr-3">{String((zone.launchConfig as any)?.launchMode ?? 'unset')}</td>
                    <td className="py-2 pr-3"><Badge tone={zone.active ? 'ok' : 'neutral'}>{zone.active ? 'active' : 'inactive'}</Badge></td>
                    <td className="py-2 text-right">
                      <div className="flex justify-end gap-1.5">
                        <Button
                          size="sm"
                          variant={zone.active ? 'secondary' : 'primary'}
                          disabled={submitting}
                          onClick={() => void onToggleActive(zone)}
                          data-testid={`rides-zone-toggle-${zone.zoneId}`}
                        >
                          {zone.active ? 'Deactivate' : 'Activate'}
                        </Button>
                        <Button size="sm" variant="secondary" onClick={() => onEdit(zone)} data-testid={`rides-zone-edit-${zone.zoneId}`}>
                          Edit
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card data-testid="rides-zone-form">
        <CardTitle>{editingZoneId ? `Edit zone ${editingZoneId}` : 'Create zone'}</CardTitle>
        <CardDescription>
          {editingZoneId
            ? 'PATCH sends the audited zone update with Idempotency-Key. Keep launch config valid JSON (omitted/empty leaves launchConfig unchanged).'
            : 'POST creates a new zone with Idempotency-Key. Launch config must be valid JSON object if provided.'}
        </CardDescription>
        <form onSubmit={onSubmit} className="mt-3 space-y-3">
          <div className="grid gap-2 md:grid-cols-3">
            <label className="text-xs font-semibold text-ink-soft">
              Name
              <Input data-testid="rides-zone-name" value={form.name} onChange={(event) => patchForm({ name: event.target.value })} placeholder="Hyderabad Central" />
            </label>
            <label className="text-xs font-semibold text-ink-soft">
              City
              <Input data-testid="rides-zone-city" value={form.city} onChange={(event) => patchForm({ city: event.target.value })} placeholder="Hyderabad" />
            </label>
            <label className="text-xs font-semibold text-ink-soft">
              Tier
              <select
                data-testid="rides-zone-tier"
                value={form.tier}
                onChange={(event) => patchForm({ tier: event.target.value })}
                className="mt-1 block h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm"
              >
                {TIERS.map((tier) => <option key={tier} value={tier}>{tier}</option>)}
              </select>
            </label>
          </div>
          <label className="block text-xs font-semibold text-ink-soft">
            Pincodes (comma/space separated 6-digit PINs)
            <Input data-testid="rides-zone-pincodes" value={form.pincodesText} onChange={(event) => patchForm({ pincodesText: event.target.value })} placeholder="500081, 500032" />
          </label>
          <div className="grid gap-3 md:grid-cols-2">
            <fieldset>
              <legend className="text-xs font-semibold text-ink-soft">Enabled vehicle classes</legend>
              <div className="mt-1 flex flex-wrap gap-2">
                {VEHICLE_CLASSES.map((klass) => (
                  <label key={klass} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-2 py-1 text-xs font-semibold">
                    <input
                      type="checkbox"
                      data-testid={`rides-zone-class-${klass}`}
                      checked={form.enabledVehicleClasses.includes(klass)}
                      onChange={() => toggleClass(klass)}
                    />
                    {klass}
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend className="text-xs font-semibold text-ink-soft">Payment methods</legend>
              <div className="mt-1 flex flex-wrap gap-2">
                {PAYMENT_METHODS.map((method) => (
                  <label key={method} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-2 py-1 text-xs font-semibold">
                    <input
                      type="checkbox"
                      data-testid={`rides-zone-payment-${method}`}
                      checked={form.paymentMethods.includes(method)}
                      onChange={() => togglePayment(method)}
                    />
                    {method}
                  </label>
                ))}
              </div>
            </fieldset>
          </div>
          <div className="grid gap-2 md:grid-cols-4">
            <label className="text-xs font-semibold text-ink-soft">
              Max road km (optional)
              <Input data-testid="rides-zone-max-road-km" value={form.maxRoadKm} onChange={(event) => patchForm({ maxRoadKm: event.target.value })} inputMode="decimal" placeholder="60" />
            </label>
            <label className="flex items-center gap-2 pt-5 text-xs font-semibold text-ink-soft">
              <input type="checkbox" data-testid="rides-zone-fallback" checked={form.fallbackDistanceAllowed} onChange={(event) => patchForm({ fallbackDistanceAllowed: event.target.checked })} />
              Fallback approximate distance allowed
            </label>
            <label className="flex items-center gap-2 pt-5 text-xs font-semibold text-ink-soft">
              <input type="checkbox" data-testid="rides-zone-active" checked={form.active} onChange={(event) => patchForm({ active: event.target.checked })} />
              Zone active
            </label>
          </div>
          <label className="block text-xs font-semibold text-ink-soft">
            Launch config JSON (optional; launchMode/cashAndPersonalQrEnabled/settlementFeatures/approvals)
            <textarea
              data-testid="rides-zone-launch-config"
              value={form.launchConfigText}
              onChange={(event) => patchForm({ launchConfigText: event.target.value })}
              rows={5}
              className="mt-1 w-full rounded-xl border border-line bg-surface px-3 py-2 font-mono text-xs"
              placeholder='{"launchMode":"disabled"}'
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={submitting} data-testid="rides-zone-submit">
              {editingZoneId ? 'Update zone' : 'Create zone'}
            </Button>
            {editingZoneId ? (
              <Button type="button" variant="secondary" onClick={resetForm} data-testid="rides-zone-cancel-edit">
                Cancel edit
              </Button>
            ) : null}
          </div>
        </form>
      </Card>
    </div>
  );
}
