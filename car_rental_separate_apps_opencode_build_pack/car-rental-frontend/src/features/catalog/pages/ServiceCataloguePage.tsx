import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useCan } from '@/app/permissions';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Checkbox } from '@/shared/components/ui/Checkbox';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Switch } from '@/shared/components/ui/Switch';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { useToast } from '@/shared/components/feedback/Toast';
import { useSaveServiceOfferings, useServiceOfferings } from '../hooks/useServiceOfferings';
import type {
  ServiceOffering,
  ServiceOfferingDefaults,
  ServiceOfferingInput,
  ServiceOfferingsResponse,
} from '../api/service-offerings.api';
import {
  ASSET_CLASSES,
  BOOKING_MODES,
  TRIP_TYPES,
  tripTypesForRentalModel,
  type AssetClassCode,
  type RateUnit,
  type RentalModelCode,
  type TripTypeCode,
} from '../taxonomy';

const RATE_UNIT_OPTIONS: { value: RateUnit; label: string }[] = [
  { value: 'hour', label: 'Per hour' },
  { value: 'day', label: 'Per day' },
  { value: 'week', label: 'Per week' },
  { value: 'month', label: 'Per month' },
  { value: 'km', label: 'Per km' },
  { value: 'trip', label: 'Per trip' },
  { value: 'ton', label: 'Per ton' },
  { value: 'lift', label: 'Per lift' },
];

interface OfferingDraft {
  rentalModel: RentalModelCode;
  label: string;
  hint: string;
  mode: string;
  enabled: boolean;
  assetClasses: AssetClassCode[];
  tripTypes: TripTypeCode[];
  defaults: ServiceOfferingDefaults;
}

function toDraft(offering: ServiceOffering): OfferingDraft {
  return {
    rentalModel: offering.rentalModel,
    label: offering.label,
    hint: offering.hint,
    mode: offering.mode,
    enabled: offering.enabled,
    assetClasses: [...offering.assetClasses],
    tripTypes: [...offering.tripTypes],
    defaults: { ...offering.defaults },
  };
}

function toInput(draft: OfferingDraft): ServiceOfferingInput {
  return {
    rentalModel: draft.rentalModel,
    enabled: draft.enabled,
    assetClasses: draft.assetClasses,
    tripTypes: draft.tripTypes,
    defaults: draft.defaults,
  };
}

function cloneDrafts(list: OfferingDraft[]): OfferingDraft[] {
  return list.map((draft) => ({
    ...draft,
    assetClasses: [...draft.assetClasses],
    tripTypes: [...draft.tripTypes],
    defaults: { ...draft.defaults },
  }));
}

function firstIssue(list: OfferingDraft[]): string | null {
  if (!list.some((item) => item.enabled)) return 'Enable at least one service before saving.';
  for (const item of list) {
    if (!item.enabled) continue;
    if (!item.assetClasses.length) return `Select at least one vehicle type for ${item.label}.`;
    if (!item.tripTypes.length) return `Select at least one trip type for ${item.label}.`;
  }
  return null;
}

export function ServiceCataloguePage() {
  const can = useCan();
  const { data, isLoading, error, refetch } = useServiceOfferings();

  if (!can('settings.manage')) return <AccessDenied permission="settings.manage" />;
  if (isLoading) {
    return (
      <div className="space-y-5">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (error || !data) return <ErrorState error={error} onRetry={() => void refetch()} />;
  return <ServiceCatalogueForm initial={data} />;
}

function ServiceCatalogueForm({ initial }: { initial: ServiceOfferingsResponse }) {
  const toast = useToast();
  const saveMutation = useSaveServiceOfferings();
  const [baseline, setBaseline] = useState<OfferingDraft[]>(() => cloneDrafts(initial.offerings.map(toDraft)));
  const [draft, setDraft] = useState<OfferingDraft[]>(() => cloneDrafts(initial.offerings.map(toDraft)));

  const dirty = useMemo(
    () => JSON.stringify(draft.map(toInput)) !== JSON.stringify(baseline.map(toInput)),
    [draft, baseline],
  );
  const enabledCount = draft.filter((item) => item.enabled).length;

  const patchModel = (rentalModel: RentalModelCode, patch: Partial<OfferingDraft>) => {
    setDraft((prev) => prev.map((item) => (item.rentalModel === rentalModel ? { ...item, ...patch } : item)));
  };

  const reset = () => setDraft(cloneDrafts(baseline));

  const onSave = async () => {
    const issue = firstIssue(draft);
    if (issue) {
      toast(issue, 'danger');
      return;
    }
    try {
      const saved = await saveMutation.mutateAsync(draft.map(toInput));
      const next = cloneDrafts(saved.offerings.map(toDraft));
      setBaseline(next);
      setDraft(next);
    } catch {
      /* error toast is shown by the mutation hook */
    }
  };

  const actions = (
    <div className="flex items-center gap-2">
      <Button variant="secondary" size="sm" onClick={reset} disabled={!dirty || saveMutation.isPending}>
        Reset changes
      </Button>
      <Button size="sm" onClick={() => void onSave()} loading={saveMutation.isPending} disabled={!dirty}>
        Save changes
      </Button>
    </div>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Services & pricing"
        description="Choose what you sell, which vehicles can serve it, and the default rates and costs for each service. Changes apply to new packages, quotes and bookings — existing bookings stay untouched."
        actions={actions}
      />

      <Card className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-sm text-ink-soft">
          <Badge tone="brand">{enabledCount} of {draft.length} services enabled</Badge>
          <span>Disabled services are hidden from new packages, quotes and bookings. Monthly subscriptions are fulfilled by CaaS plans.</span>
        </div>
        {dirty && <span className="text-xs font-semibold text-amber-700">Unsaved changes</span>}
      </Card>

      <div className="grid grid-cols-1 gap-4">
        {draft.map((item) => (
          <OfferingCard
            key={item.rentalModel}
            item={item}
            onChange={(patch) => patchModel(item.rentalModel, patch)}
          />
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-xs text-ink-mute">All 10 built-in services are shown. Custom services arrive in a later release.</span>
        {actions}
      </div>
    </div>
  );
}

function Chip({
  selected,
  onClick,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={
        selected
          ? 'min-h-9 rounded-full bg-brand-600 px-3 py-1.5 text-xs font-bold text-white'
          : 'min-h-9 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-ink-soft hover:border-brand-300'
      }
    >
      {children}
    </button>
  );
}

function NumberField({
  id,
  label,
  value,
  onChange,
  suffix,
}: {
  id: string;
  label: string;
  value: number;
  onChange: (value: number) => void;
  suffix?: string;
}) {
  return (
    <div>
      <label htmlFor={id} className="field-label">
        {label}{suffix ? ` (${suffix})` : ''}
      </label>
      <Input
        id={id}
        type="number"
        min={0}
        value={Number.isFinite(value) ? String(value) : '0'}
        onChange={(event) => {
          const next = Number(event.target.value);
          onChange(Number.isFinite(next) && next >= 0 ? next : 0);
        }}
      />
    </div>
  );
}

function OfferingCard({
  item,
  onChange,
}: {
  item: OfferingDraft;
  onChange: (patch: Partial<OfferingDraft>) => void;
}) {
  const [showAllTrips, setShowAllTrips] = useState(false);
  const recommended = tripTypesForRentalModel(item.rentalModel);
  const visibleTripTypes: readonly TripTypeCode[] = showAllTrips
    ? TRIP_TYPES.map((entry) => entry.code)
    : Array.from(new Set<TripTypeCode>([...recommended, ...item.tripTypes]));
  const modeLabel = BOOKING_MODES.find((entry) => entry.code === item.mode)?.label ?? item.mode;

  const toggleAssetClass = (code: AssetClassCode) => {
    onChange({
      assetClasses: item.assetClasses.includes(code)
        ? item.assetClasses.filter((value) => value !== code)
        : [...item.assetClasses, code],
    });
  };

  const toggleTripType = (code: TripTypeCode) => {
    onChange({
      tripTypes: item.tripTypes.includes(code)
        ? item.tripTypes.filter((value) => value !== code)
        : [...item.tripTypes, code],
    });
  };

  const patchDefaults = (patch: Partial<ServiceOfferingDefaults>) => {
    onChange({ defaults: { ...item.defaults, ...patch } });
  };

  return (
    <Card className={item.enabled ? '' : 'opacity-80'} data-testid={`offering-${item.rentalModel}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-bold text-ink">{item.label}</h2>
            <Badge tone={item.enabled ? 'ok' : 'neutral'}>{item.enabled ? 'Enabled' : 'Disabled'}</Badge>
            <Badge tone="info">{modeLabel}</Badge>
          </div>
          <p className="mt-1 text-sm text-ink-soft">{item.hint}</p>
        </div>
        <Switch
          checked={item.enabled}
          onCheckedChange={(checked) => onChange({ enabled: checked })}
          label={`Enable ${item.label}`}
        />
      </div>

      {!item.enabled ? (
        <p className="mt-3 text-xs text-ink-mute">
          Off — this service is hidden from new packages, quotes and bookings. Turn it on to configure its vehicles,
          trip types and pricing defaults.
        </p>
      ) : (
        <div className="mt-4 space-y-5 border-t border-line pt-4">
          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="field-label mb-0">Vehicle types that can serve this service</span>
              {item.assetClasses.length === 0 && (
                <span className="text-xs font-semibold text-amber-700">Select at least one vehicle type.</span>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {ASSET_CLASSES.map((entry) => (
                <Chip
                  key={entry.code}
                  selected={item.assetClasses.includes(entry.code)}
                  onClick={() => toggleAssetClass(entry.code)}
                >
                  {entry.onboardingLabel}
                </Chip>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="field-label mb-0">Trip types offered</span>
              {item.tripTypes.length === 0 && (
                <span className="text-xs font-semibold text-amber-700">Select at least one trip type.</span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {visibleTripTypes.map((code) => {
                const entry = TRIP_TYPES.find((trip) => trip.code === code)!;
                return (
                  <Chip key={code} selected={item.tripTypes.includes(code)} onClick={() => toggleTripType(code)}>
                    {entry.shortLabel}
                  </Chip>
                );
              })}
              <button
                type="button"
                onClick={() => setShowAllTrips((value) => !value)}
                className="min-h-9 rounded-full px-3 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-50"
              >
                {showAllTrips ? 'Show recommended only' : `Show all ${TRIP_TYPES.length} trip types`}
              </button>
            </div>
          </div>

          <div>
            <span className="field-label">Defaults for this service</span>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label htmlFor={`${item.rentalModel}-rate-unit`} className="field-label">Rate unit</label>
                <Select
                  id={`${item.rentalModel}-rate-unit`}
                  value={item.defaults.rateUnit}
                  onChange={(value) => patchDefaults({ rateUnit: value as RateUnit })}
                  options={RATE_UNIT_OPTIONS}
                />
              </div>
              <NumberField
                id={`${item.rentalModel}-min-units`}
                label="Minimum units"
                value={item.defaults.minUnits}
                onChange={(value) => patchDefaults({ minUnits: value })}
              />
              <NumberField
                id={`${item.rentalModel}-included-km`}
                label="Included km"
                value={item.defaults.includedKm}
                onChange={(value) => patchDefaults({ includedKm: value })}
              />
              <NumberField
                id={`${item.rentalModel}-deposit`}
                label="Security deposit"
                suffix="₹"
                value={item.defaults.deposit}
                onChange={(value) => patchDefaults({ deposit: value })}
              />
              <NumberField
                id={`${item.rentalModel}-driver-per-day`}
                label="Driver per day"
                suffix="₹"
                value={item.defaults.driverPerDay}
                onChange={(value) => patchDefaults({ driverPerDay: value })}
              />
              <NumberField
                id={`${item.rentalModel}-night-charge`}
                label="Night charge"
                suffix="₹"
                value={item.defaults.nightCharge}
                onChange={(value) => patchDefaults({ nightCharge: value })}
              />
              <NumberField
                id={`${item.rentalModel}-gst-rate`}
                label="GST"
                suffix="%"
                value={item.defaults.gstRate}
                onChange={(value) => patchDefaults({ gstRate: value })}
              />
              <div>
                <span className="field-label">Driver</span>
                <Checkbox
                  id={`${item.rentalModel}-driver-included`}
                  checked={item.defaults.driverIncluded}
                  onChange={(event) => patchDefaults({ driverIncluded: event.target.checked })}
                  label="Chauffeur included by default"
                />
              </div>
            </div>
          </div>

          {item.rentalModel === 'monthlySubscription' && (
            <p className="rounded-lg bg-brand-50 px-3 py-2 text-xs text-brand-800">
              Monthly subscriptions are fulfilled by CaaS plans.{' '}
              <Link to="/admin/subscriptions/plans" className="font-semibold underline">
                Manage subscription plans
              </Link>
            </p>
          )}
        </div>
      )}
    </Card>
  );
}
