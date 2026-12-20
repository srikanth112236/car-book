import { useEffect, useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import {
  assetFiltersFor,
  type AssetFilterFieldDefinition,
} from '../../lib/asset-filters';
import { ASSET_SPEC_CLASSES } from '../../lib/asset-specs';
import type { MarketplaceSearchPatch, MarketplaceSearchState } from '../../lib/search-state';

export interface SpecFilterPanelProps {
  state: MarketplaceSearchState;
  updateState: (patch: MarketplaceSearchPatch) => void;
}

function NumberSpecField({
  def,
  value,
  onCommit,
}: {
  def: AssetFilterFieldDefinition;
  value: string | undefined;
  onCommit: (next: string | undefined) => void;
}) {
  const [draft, setDraft] = useState(value ?? '');
  const [error, setError] = useState('');

  useEffect(() => {
    setDraft(value ?? '');
    setError('');
  }, [value, def.key]);

  const handleChange = (raw: string) => {
    setDraft(raw);
    const trimmed = raw.trim();
    if (!trimmed) {
      setError('');
      onCommit(undefined);
      return;
    }
    const n = Number(trimmed);
    if (!Number.isFinite(n)) {
      setError(`${def.label} must be a number`);
      return;
    }
    if (def.min !== undefined && n < def.min) {
      setError(`${def.label} must be at least ${def.min}`);
      return;
    }
    if (def.max !== undefined && n > def.max) {
      setError(`${def.label} must be at most ${def.max}`);
      return;
    }
    setError('');
    onCommit(String(n));
  };

  const errorId = `spec-filter-${def.key}-error`;
  return (
    <div className="min-w-0" data-spec-filter-field={def.key}>
      <label htmlFor={`spec-filter-${def.key}`} className="mb-1 block text-[10px] font-bold uppercase tracking-[0.1em] text-[#77807b]">
        {def.label}{def.unit ? ` (${def.unit})` : ''}
      </label>
      <input
        id={`spec-filter-${def.key}`}
        data-testid={`spec-filter-${def.key}`}
        aria-label={def.label}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        inputMode="decimal"
        value={draft}
        placeholder={def.placeholder ?? ''}
        onChange={(event) => handleChange(event.target.value)}
        className={`h-9 w-full rounded-xl border bg-white px-2.5 text-xs font-semibold text-[#12201c] outline-none transition focus:border-[#0f5e4f] focus:ring-2 focus:ring-[#0f5e4f]/15 ${
          error ? 'border-red-300' : 'border-[#ddd6c8]'
        }`}
      />
      {error && (
        <span id={errorId} role="alert" className="mt-1 block text-[10px] text-red-700">
          {error}
        </span>
      )}
    </div>
  );
}

function TextSpecField({
  def,
  value,
  onCommit,
}: {
  def: AssetFilterFieldDefinition;
  value: string | undefined;
  onCommit: (next: string | undefined) => void;
}) {
  const [draft, setDraft] = useState(value ?? '');

  useEffect(() => {
    setDraft(value ?? '');
  }, [value, def.key]);

  const commit = () => {
    const trimmed = draft.trim();
    if (!trimmed) onCommit(undefined);
    else onCommit(trimmed.slice(0, def.maxLength ?? 80));
  };

  return (
    <div className="min-w-0" data-spec-filter-field={def.key}>
      <label htmlFor={`spec-filter-${def.key}`} className="mb-1 block text-[10px] font-bold uppercase tracking-[0.1em] text-[#77807b]">
        {def.label}
      </label>
      <input
        id={`spec-filter-${def.key}`}
        data-testid={`spec-filter-${def.key}`}
        aria-label={def.label}
        type="text"
        maxLength={def.maxLength ?? 80}
        value={draft}
        placeholder={def.placeholder ?? ''}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commit();
          }
        }}
        className="h-9 w-full rounded-xl border border-[#ddd6c8] bg-white px-2.5 text-xs font-semibold text-[#12201c] outline-none transition focus:border-[#0f5e4f] focus:ring-2 focus:ring-[#0f5e4f]/15"
      />
    </div>
  );
}

function ToggleButtons({
  def,
  value,
  onSelect,
}: {
  def: AssetFilterFieldDefinition;
  value: string | undefined;
  onSelect: (next: string | undefined) => void;
}) {
  const options = def.type === 'boolean' ? ['true', 'false'] : def.options ?? [];
  const labels = def.type === 'boolean' ? { true: 'Yes', false: 'No' } : {};
  return (
    <div
      role="group"
      aria-label={`${def.label} filter`}
      data-testid={`spec-filter-${def.key}`}
      data-spec-filter-field={def.key}
      className="min-w-0"
    >
      <div className="mb-1 text-[10px] font-bold uppercase tracking-[0.1em] text-[#77807b]">{def.label}</div>
      <div className="flex flex-wrap gap-1.5">
        {options.map((option) => {
          const active = value === option;
          const label = def.type === 'boolean' ? labels[option as 'true' | 'false'] : option;
          return (
            <button
              key={option}
              type="button"
              data-testid={`spec-filter-${def.key}-${option}`}
              aria-pressed={active}
              onClick={() => onSelect(active ? undefined : option)}
              className={`mk-tap rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                active
                  ? 'border-[#0f5e4f] bg-[#0f5e4f] text-white shadow-[0_8px_18px_-12px_rgba(15,94,79,0.9)]'
                  : 'border-[#ddd6c8] bg-white text-[#3d4944] hover:border-[#0f5e4f]/45 hover:text-[#0f5e4f]'
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Chunk 1.4: schema-driven filter fields that swap with the selected asset
 * class. Rendered inside the desktop filter drawer and mobile filter sheet.
 * No fake options: labels/options come from the shared asset-class schema.
 */
export function SpecFilterPanel({ state, updateState }: SpecFilterPanelProps) {
  const assetClass = state.assetClass;
  const filters = assetFiltersFor(assetClass);
  if (!assetClass) {
    return (
      <div
        data-testid="spec-filter-hint"
        className="mt-4 rounded-xl border border-dashed border-[#ddd6c8] bg-white/70 px-3.5 py-2.5 text-[11px] text-[#77807b]"
      >
        Select a vehicle type above to see type-specific filters (seats, fuel, body type, lift, axles, attachment…).
      </div>
    );
  }
  if (!filters.length) return null;
  const classLabel = ASSET_SPEC_CLASSES[assetClass]?.label ?? assetClass;
  const specs = state.specs ?? {};

  const setSpec = (key: string, value: string | undefined) => {
    const next = { ...specs };
    if (value === undefined || value === '') delete next[key];
    else next[key] = value;
    updateState({ specs: Object.keys(next).length ? next : undefined });
  };

  return (
    <section
      data-testid="spec-filter-panel"
      data-asset-class={assetClass}
      aria-label={`${classLabel} filters`}
      className="mt-4 rounded-2xl border border-[#e5dfd3] bg-white/80 p-3.5"
    >
      <h3 className="mb-3 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#0f5e4f]">
        <SlidersHorizontal size={12} aria-hidden />
        {classLabel} filters
      </h3>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {filters.map((def) => {
          const current = specs[def.key];
          if (def.type === 'minNumber' || def.type === 'maxNumber') {
            return (
              <NumberSpecField
                key={`${assetClass}:${def.key}`}
                def={def}
                value={current}
                onCommit={(next) => setSpec(def.key, next)}
              />
            );
          }
          if (def.type === 'text') {
            return (
              <TextSpecField
                key={`${assetClass}:${def.key}`}
                def={def}
                value={current}
                onCommit={(next) => setSpec(def.key, next)}
              />
            );
          }
          return (
            <ToggleButtons
              key={`${assetClass}:${def.key}`}
              def={def}
              value={current}
              onSelect={(next) => setSpec(def.key, next)}
            />
          );
        })}
      </div>
    </section>
  );
}
