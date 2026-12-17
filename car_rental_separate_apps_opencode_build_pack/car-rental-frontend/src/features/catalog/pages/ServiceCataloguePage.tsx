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
import {
  useCreateCustomOffering,
  useCreateTripType,
  useDeleteCustomOffering,
  useDeleteTripType,
  useSaveServiceOfferings,
  useServiceOfferings,
  useUpdateTripType,
} from '../hooks/useServiceOfferings';
import type {
  ServiceOffering,
  ServiceOfferingDefaults,
  ServiceOfferingInput,
  ServiceOfferingsResponse,
} from '../api/service-offerings.api';
import {
  ASSET_CLASSES,
  BOOKING_MODES,
  RATE_UNIT_OPTIONS,
  tripTypesForRentalModel,
  type AssetClassCode,
  type BookingModeCode,
  type RateUnit,
  type RentalModelCode,
} from '../taxonomy';
import {
  tripDefinitionsFromResponse,
  tripTypeDisplayLabel,
  type TripTypeDefinition,
} from '../tenant-catalog';

interface OfferingDraft {
  rentalModel: string;
  label: string;
  hint: string;
  mode: string;
  enabled: boolean;
  custom: boolean;
  assetClasses: AssetClassCode[];
  tripTypes: string[];
  defaults: ServiceOfferingDefaults;
}

function toDraft(offering: ServiceOffering): OfferingDraft {
  return {
    rentalModel: offering.rentalModel,
    label: offering.label,
    hint: offering.hint || '',
    mode: offering.mode,
    enabled: offering.enabled,
    custom: Boolean(offering.custom),
    assetClasses: [...offering.assetClasses],
    tripTypes: [...offering.tripTypes],
    defaults: { ...offering.defaults },
  };
}

function toInput(draft: OfferingDraft): ServiceOfferingInput {
  const input: ServiceOfferingInput = {
    rentalModel: draft.rentalModel,
    enabled: draft.enabled,
    assetClasses: draft.assetClasses,
    tripTypes: draft.tripTypes,
    defaults: draft.defaults,
  };
  if (draft.custom) {
    input.label = draft.label;
    input.hint = draft.hint;
    input.mode = draft.mode as BookingModeCode;
  }
  return input;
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
  const createCustomMutation = useCreateCustomOffering();
  const deleteCustomMutation = useDeleteCustomOffering();
  const createTripMutation = useCreateTripType();
  const deleteTripMutation = useDeleteTripType();
  const updateTripMutation = useUpdateTripType();
  const [baseline, setBaseline] = useState<OfferingDraft[]>(() => cloneDrafts(initial.offerings.map(toDraft)));
  const [draft, setDraft] = useState<OfferingDraft[]>(() => cloneDrafts(initial.offerings.map(toDraft)));
  const [tripDefinitions, setTripDefinitions] = useState<TripTypeDefinition[]>(() =>
    tripDefinitionsFromResponse(initial.tripTypes, initial.offerings),
  );
  const [newTripLabel, setNewTripLabel] = useState('');
  const [editingTrip, setEditingTrip] = useState<{ code: string; label: string } | null>(null);
  const [customForm, setCustomForm] = useState<{
    label: string;
    hint: string;
    mode: BookingModeCode;
    assetClasses: AssetClassCode[];
    tripTypes: string[];
  }>({
    label: '',
    hint: '',
    mode: 'custom',
    assetClasses: ['car'],
    tripTypes: [],
  });

  const applyServerResponse = (response: ServiceOfferingsResponse) => {
    const next = cloneDrafts(response.offerings.map(toDraft));
    setBaseline(next);
    setDraft(next);
    setTripDefinitions(tripDefinitionsFromResponse(response.tripTypes, response.offerings));
  };

  const dirty = useMemo(
    () => JSON.stringify(draft.map(toInput)) !== JSON.stringify(baseline.map(toInput)),
    [draft, baseline],
  );
  const enabledCount = draft.filter((item) => item.enabled).length;
  const customTripTypes = tripDefinitions.filter((definition) => definition.custom);
  const usedByCount = (code: string) => draft.filter((item) => item.tripTypes.includes(code)).length;

  const patchModel = (rentalModel: string, patch: Partial<OfferingDraft>) => {
    setDraft((prev) => prev.map((item) => (item.rentalModel === rentalModel ? { ...item, ...patch } : item)));
  };

  const toggleMatrixCell = (rentalModel: string, code: AssetClassCode) => {
    setDraft((prev) =>
      prev.map((item) => {
        if (item.rentalModel !== rentalModel) return item;
        const has = item.assetClasses.includes(code);
        return {
          ...item,
          assetClasses: has
            ? item.assetClasses.filter((value) => value !== code)
            : [...item.assetClasses, code],
        };
      }),
    );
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
      applyServerResponse(saved);
    } catch {
      /* error toast is shown by the mutation hook */
    }
  };

  const addTripType = async () => {
    const label = newTripLabel.trim();
    if (!label) {
      toast('Enter a trip type name first', 'danger');
      return;
    }
    try {
      const saved = await createTripMutation.mutateAsync({ label });
      applyServerResponse(saved);
      setNewTripLabel('');
    } catch {
      /* error toast is shown by the mutation hook */
    }
  };

  const saveTripRename = async () => {
    if (!editingTrip) return;
    const label = editingTrip.label.trim();
    if (!label) {
      toast('Trip type name is required', 'danger');
      return;
    }
    try {
      const saved = await updateTripMutation.mutateAsync({
        code: editingTrip.code,
        input: { label, shortLabel: label },
      });
      applyServerResponse(saved);
      setEditingTrip(null);
    } catch {
      /* error toast is shown by the mutation hook */
    }
  };

  const removeTripType = async (code: string) => {
    try {
      const saved = await deleteTripMutation.mutateAsync(code);
      applyServerResponse(saved);
      if (editingTrip?.code === code) setEditingTrip(null);
    } catch {
      /* error toast is shown by the mutation hook */
    }
  };

  const addCustomService = async () => {
    const label = customForm.label.trim();
    if (!label) {
      toast('Service name is required', 'danger');
      return;
    }
    if (!customForm.assetClasses.length) {
      toast('Select at least one vehicle type', 'danger');
      return;
    }
    if (!customForm.tripTypes.length) {
      toast('Select at least one trip type', 'danger');
      return;
    }
    try {
      const saved = await createCustomMutation.mutateAsync({
        label,
        hint: customForm.hint.trim() || undefined,
        mode: customForm.mode,
        enabled: true,
        assetClasses: customForm.assetClasses,
        tripTypes: customForm.tripTypes,
      });
      applyServerResponse(saved);
      setCustomForm({ label: '', hint: '', mode: 'custom', assetClasses: ['car'], tripTypes: [] });
    } catch {
      /* error toast is shown by the mutation hook */
    }
  };

  const removeCustomService = async (item: OfferingDraft) => {
    if (!window.confirm(`Remove the custom service "${item.label}"?`)) return;
    try {
      const saved = await deleteCustomMutation.mutateAsync(item.rentalModel);
      applyServerResponse(saved);
    } catch {
      /* error toast is shown by the mutation hook */
    }
  };

  const toggleCustomFormAsset = (code: AssetClassCode) => {
    setCustomForm((prev) => ({
      ...prev,
      assetClasses: prev.assetClasses.includes(code)
        ? prev.assetClasses.filter((value) => value !== code)
        : [...prev.assetClasses, code],
    }));
  };

  const toggleCustomFormTrip = (code: string) => {
    setCustomForm((prev) => ({
      ...prev,
      tripTypes: prev.tripTypes.includes(code)
        ? prev.tripTypes.filter((value) => value !== code)
        : [...prev.tripTypes, code],
    }));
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

      {/* Custom trip types */}
      <Card data-testid="custom-trip-types">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-ink">Custom trip types</h2>
            <p className="mt-1 text-sm text-ink-soft">
              Define trip types specific to your business (e.g. Drone show, Film shoot). They become
              selectable on services, packages, rate rules and the booking wizard.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="new-trip-type-label" className="sr-only">New trip type name</label>
            <Input
              id="new-trip-type-label"
              value={newTripLabel}
              onChange={(event) => setNewTripLabel(event.target.value)}
              placeholder="e.g. Drone show"
              className="w-52"
            />
            <Button
              size="sm"
              variant="secondary"
              data-testid="add-trip-type-btn"
              loading={createTripMutation.isPending}
              onClick={() => void addTripType()}
            >
              Add trip type
            </Button>
          </div>
        </div>
        {customTripTypes.length === 0 ? (
          <p className="mt-3 text-xs text-ink-mute">
            No custom trip types yet. Add one above, then tick it on any service.
          </p>
        ) : (
          <div className="mt-3 space-y-2">
            {customTripTypes.map((definition) => {
              const usedBy = usedByCount(definition.code);
              const editing = editingTrip?.code === definition.code;
              return (
                <div
                  key={definition.code}
                  data-testid={`custom-trip-type-${definition.code}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2"
                >
                  {editing ? (
                    <div className="flex flex-1 flex-wrap items-center gap-2">
                      <Input
                        aria-label={`Trip type name ${definition.label}`}
                        value={editingTrip?.label ?? ''}
                        onChange={(event) =>
                          setEditingTrip({ code: definition.code, label: event.target.value })
                        }
                        className="w-56"
                      />
                      <Button
                        size="sm"
                        loading={updateTripMutation.isPending}
                        onClick={() => void saveTripRename()}
                      >
                        Save name
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => setEditingTrip(null)}>
                        Cancel
                      </Button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-ink">{definition.label}</span>
                      <Badge tone="brand">Custom</Badge>
                      <span className="font-mono text-[11px] text-ink-mute">{definition.code}</span>
                      <span className="text-xs text-ink-mute">
                        Used by {usedBy} service{usedBy === 1 ? '' : 's'}
                      </span>
                    </div>
                  )}
                  {!editing && (
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setEditingTrip({ code: definition.code, label: definition.label })}
                      >
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        loading={deleteTripMutation.isPending}
                        onClick={() => void removeTripType(definition.code)}
                      >
                        <span className="text-danger">Remove</span>
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Add custom service */}
      <Card data-testid="add-custom-service">
        <div>
          <h2 className="text-base font-bold text-ink">Add a custom service</h2>
          <p className="mt-1 text-sm text-ink-soft">
            Sell something that is not one of the built-in services. Pick a name, booking mode,
            vehicle types and trip types — it immediately works in packages, rate rules, quotes and
            bookings.
          </p>
        </div>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label htmlFor="custom-service-label" className="field-label">Service name *</label>
            <Input
              id="custom-service-label"
              value={customForm.label}
              onChange={(event) => setCustomForm({ ...customForm, label: event.target.value })}
              placeholder="e.g. Drone light shows"
            />
          </div>
          <div>
            <label htmlFor="custom-service-hint" className="field-label">Short description</label>
            <Input
              id="custom-service-hint"
              value={customForm.hint}
              onChange={(event) => setCustomForm({ ...customForm, hint: event.target.value })}
              placeholder="Shown to staff in pickers"
            />
          </div>
          <div>
            <label htmlFor="custom-service-mode" className="field-label">Booking mode</label>
            <Select
              id="custom-service-mode"
              value={customForm.mode}
              onChange={(value) => setCustomForm({ ...customForm, mode: value as BookingModeCode })}
              options={BOOKING_MODES.map((entry) => ({ value: entry.code, label: entry.label }))}
              placeholder=""
            />
          </div>
          <div className="flex items-end">
            <Button
              data-testid="add-custom-service-btn"
              loading={createCustomMutation.isPending}
              onClick={() => void addCustomService()}
            >
              Add custom service
            </Button>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-1 gap-4 border-t border-line pt-4 lg:grid-cols-2">
          <div>
            <span className="field-label">Vehicle types *</span>
            <div className="flex flex-wrap gap-2">
              {ASSET_CLASSES.map((entry) => (
                <Chip
                  key={entry.code}
                  selected={customForm.assetClasses.includes(entry.code)}
                  onClick={() => toggleCustomFormAsset(entry.code)}
                >
                  {entry.onboardingLabel}
                </Chip>
              ))}
            </div>
          </div>
          <div>
            <span className="field-label">Trip types *</span>
            <div className="flex max-h-36 flex-wrap gap-2 overflow-y-auto rounded-lg border border-line p-2">
              {tripDefinitions.map((definition) => (
                <Chip
                  key={definition.code}
                  selected={customForm.tripTypes.includes(definition.code)}
                  onClick={() => toggleCustomFormTrip(definition.code)}
                >
                  {tripTypeDisplayLabel(tripDefinitions, definition.code, { short: true })}
                </Chip>
              ))}
            </div>
          </div>
        </div>
      </Card>

      {/* Asset-class matrix editor */}
      <Card data-testid="asset-class-matrix">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-ink">Service × vehicle type matrix</h2>
            <p className="mt-1 text-sm text-ink-soft">
              Tick every vehicle type each service can serve. Matrix edits stay in this draft until
              you press Save changes.
            </p>
          </div>
          {dirty && <span className="text-xs font-semibold text-amber-700">Unsaved matrix changes</span>}
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="min-w-full border-separate border-spacing-0 text-xs">
            <thead>
              <tr>
                <th className="sticky left-0 bg-surface px-2 py-2 text-left font-bold text-ink-soft">Service</th>
                {ASSET_CLASSES.map((entry) => (
                  <th key={entry.code} className="px-2 py-2 text-center font-semibold text-ink-soft">
                    {entry.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {draft.map((item) => (
                <tr key={item.rentalModel} data-testid={`matrix-row-${item.rentalModel}`}>
                  <th scope="row" className="sticky left-0 bg-surface px-2 py-1.5 text-left font-semibold text-ink">
                    <span className="inline-flex items-center gap-1.5">
                      {item.label}
                      {item.custom && <Badge tone="brand">Custom</Badge>}
                    </span>
                  </th>
                  {ASSET_CLASSES.map((entry) => (
                    <td key={entry.code} className="px-2 py-1.5 text-center">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-brand-600"
                        aria-label={`${item.label} supports ${entry.label}`}
                        data-testid={`matrix-cell-${item.rentalModel}-${entry.code}`}
                        checked={item.assetClasses.includes(entry.code)}
                        onChange={() => toggleMatrixCell(item.rentalModel, entry.code)}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-4">
        {draft.map((item) => (
          <OfferingCard
            key={item.rentalModel}
            item={item}
            tripDefinitions={tripDefinitions}
            onChange={(patch) => patchModel(item.rentalModel, patch)}
            onRemoveCustom={() => void removeCustomService(item)}
            deletingCustom={deleteCustomMutation.isPending}
          />
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-xs text-ink-mute">
          {draft.length} services shown ({customTripTypes.length} custom trip type
          {customTripTypes.length === 1 ? '' : 's'}). Built-in services can be enabled or disabled;
          custom services can be renamed, reconfigured or removed.
        </span>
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
  tripDefinitions,
  onChange,
  onRemoveCustom,
  deletingCustom,
}: {
  item: OfferingDraft;
  tripDefinitions: readonly TripTypeDefinition[];
  onChange: (patch: Partial<OfferingDraft>) => void;
  onRemoveCustom: () => void;
  deletingCustom: boolean;
}) {
  const [showAllTrips, setShowAllTrips] = useState(false);
  const recommended = item.custom
    ? []
    : tripTypesForRentalModel(item.rentalModel as RentalModelCode);
  const allTripCodes = tripDefinitions.map((definition) => definition.code);
  const visibleTripTypes: string[] = showAllTrips
    ? allTripCodes
    : Array.from(new Set<string>([...recommended, ...item.tripTypes]));
  const modeLabel = BOOKING_MODES.find((entry) => entry.code === item.mode)?.label ?? item.mode;

  const toggleAssetClass = (code: AssetClassCode) => {
    onChange({
      assetClasses: item.assetClasses.includes(code)
        ? item.assetClasses.filter((value) => value !== code)
        : [...item.assetClasses, code],
    });
  };

  const toggleTripType = (code: string) => {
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
            {item.custom && <Badge tone="brand">Custom</Badge>}
          </div>
          <p className="mt-1 text-sm text-ink-soft">{item.hint}</p>
        </div>
        <Switch
          checked={item.enabled}
          onCheckedChange={(checked) => onChange({ enabled: checked })}
          label={`Enable ${item.label}`}
        />
      </div>

      {item.custom && (
        <div className="mt-4 grid grid-cols-1 gap-4 border-t border-line pt-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label htmlFor={`custom-label-${item.rentalModel}`} className="field-label">Service name</label>
            <Input
              id={`custom-label-${item.rentalModel}`}
              value={item.label}
              onChange={(event) => onChange({ label: event.target.value })}
            />
          </div>
          <div>
            <label htmlFor={`custom-hint-${item.rentalModel}`} className="field-label">Short description</label>
            <Input
              id={`custom-hint-${item.rentalModel}`}
              value={item.hint}
              onChange={(event) => onChange({ hint: event.target.value })}
            />
          </div>
          <div>
            <label htmlFor={`custom-mode-${item.rentalModel}`} className="field-label">Booking mode</label>
            <Select
              id={`custom-mode-${item.rentalModel}`}
              value={item.mode}
              onChange={(value) => onChange({ mode: value })}
              options={BOOKING_MODES.map((entry) => ({ value: entry.code, label: entry.label }))}
              placeholder=""
            />
          </div>
          <div className="flex items-end">
            <Button
              size="sm"
              variant="ghost"
              data-testid={`delete-custom-service-${item.rentalModel}`}
              loading={deletingCustom}
              onClick={onRemoveCustom}
            >
              <span className="text-danger">Remove custom service</span>
            </Button>
          </div>
        </div>
      )}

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
              {visibleTripTypes.map((code) => (
                <Chip key={code} selected={item.tripTypes.includes(code)} onClick={() => toggleTripType(code)}>
                  {tripTypeDisplayLabel(tripDefinitions, code, { short: true })}
                </Chip>
              ))}
              <button
                type="button"
                onClick={() => setShowAllTrips((value) => !value)}
                className="min-h-9 rounded-full px-3 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-50"
              >
                {showAllTrips
                  ? 'Show recommended only'
                  : `Show all ${tripDefinitions.length} trip types`}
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
