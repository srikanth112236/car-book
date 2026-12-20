import type { ReactNode } from 'react';
import { BadgeCheck, CalendarDays, MapPin, ShieldCheck, Zap } from 'lucide-react';
import { Chip } from './ui-kit';
import type { MarketplaceSearchPatch, MarketplaceSearchState } from '../../lib/search-state';
import { TRUST_READINESS_OPTIONS, type TrustReadinessKey } from '../../lib/trust-readiness';

export interface TrustReadinessFacets {
  trust?: Partial<Record<TrustReadinessKey, number>>;
}

export interface TrustReadinessPanelProps {
  state: MarketplaceSearchState;
  updateState: (patch: MarketplaceSearchPatch) => void;
  facets: TrustReadinessFacets | null;
}

const TRUST_ICONS: Record<TrustReadinessKey, ReactNode> = {
  rcVerified: <BadgeCheck size={13} />,
  zeroDeposit: <ShieldCheck size={13} />,
  freeCancellation: <CalendarDays size={13} />,
  liveGps: <MapPin size={13} />,
  instantBook: <Zap size={13} />,
};

/**
 * Chunk 1.7: trust/readiness filter chips with live facet counts from the API.
 * Toggling a chip writes the canonical URL flag (`rcVerified=1`, etc.) and
 * filters listings through the same explicit source mapping.
 */
export function TrustReadinessPanel({ state, updateState, facets }: TrustReadinessPanelProps) {
  const toggle = (key: TrustReadinessKey) => {
    const flags = { ...(state.flags ?? {}) };
    if (flags[key]) delete flags[key];
    else flags[key] = true;
    updateState({ flags: Object.keys(flags).length > 0 ? flags : undefined });
  };

  return (
    <div
      data-testid="trust-readiness-panel"
      role="group"
      aria-label="Trust and readiness"
      className="mt-4 rounded-2xl border border-[#e5dfd3] bg-white/70 p-3.5"
    >
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
        <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9aa39f]">Trust &amp; readiness</span>
        <span className="text-[10px] text-[#8b948f]">Only verified source data — no fabricated badges.</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {TRUST_READINESS_OPTIONS.map((option) => {
          const active = Boolean(state.flags?.[option.key]);
          const count = facets?.trust?.[option.key];
          return (
            <span key={option.key} title={option.hint} data-testid={`trust-chip-wrap-${option.key}`}>
              <span className="inline-flex items-center">
                <Chip
                  active={active}
                  icon={TRUST_ICONS[option.key]}
                  ariaLabel={option.label}
                  onClick={() => toggle(option.key)}
                >
                  {option.label}
                  {typeof count === 'number' && (
                    <span aria-hidden className="ml-0.5 tabular-nums opacity-70">
                      ({count})
                    </span>
                  )}
                </Chip>
              </span>
            </span>
          );
        })}
      </div>
    </div>
  );
}
