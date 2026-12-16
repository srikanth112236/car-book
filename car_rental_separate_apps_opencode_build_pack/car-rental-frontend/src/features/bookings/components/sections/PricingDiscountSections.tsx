import { useEffect, useRef, useState } from 'react';
import { useCreateQuote, useValidateCoupon } from '@/features/bookings/hooks/useBookings';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Badge } from '@/shared/components/ui/Badge';
import { useBranchStore } from '@/app/branch-store';
import type { WizardApi } from '@/features/bookings/hooks/useBookingWizard';
import { buildTrip } from '@/features/bookings/hooks/useBookingWizard';

/** Trip days for driver billing: return date wins, else estimated hours, min 1. */
export function driverDaysFor(state: {
  withDriver: boolean;
  scheduledAt: string;
  returnAt: string;
  estimatedHours: string;
}): number {
  if (!state.withDriver) return 0;
  if (state.scheduledAt && state.returnAt) {
    const days = Math.ceil(
      (new Date(state.returnAt).getTime() - new Date(state.scheduledAt).getTime()) / 86400000,
    );
    if (Number.isFinite(days) && days > 0) return days;
  }
  if (state.estimatedHours && Number(state.estimatedHours) > 0) {
    return Math.max(1, Math.ceil(Number(state.estimatedHours) / 24));
  }
  return 1;
}

/** The payload that produces a server-priced quote for the current wizard state. */
export function quoteInputFromState(state: any, branchId?: string) {
  const num = (v: string) => (v && Number(v) > 0 ? Number(v) : undefined);
  return {
    branchId: branchId && branchId !== 'all' ? branchId : undefined,
    customerId: state.customerId || undefined,
    leadId: state.leadId || undefined,
    bookingType: state.bookingType,
    trip: buildTrip(state),
    vehicleCategory: state.vehicleCategory,
    assetClass: state.assetClass,
    packageId: state.packageId || undefined,
    rateCardId: state.rateCardId || undefined,
    projectSiteId: state.projectSiteId || undefined,
    rateUnit: state.rateUnit || undefined,
    units: state.units ? Number(state.units) : undefined,
    estimatedKm: state.estimatedKm ? Number(state.estimatedKm) : undefined,
    estimatedHours: state.estimatedHours ? Number(state.estimatedHours) : undefined,
    withDriver: state.withDriver,
    driverDays: driverDaysFor(state),
    driverCharge: num(state.driverCharge),
    toll: num(state.toll),
    parking: num(state.parking),
    airportFee: num(state.airportFee),
    nightCharge: num(state.nightCharge),
    taxRate: state.taxRate ? Number(state.taxRate) / 100 : undefined,
  };
}

export function PricingSection({ wizard }: { wizard: WizardApi }) {
  const { state, patch, trip, quote, setQuote, setStep } = wizard;
  const { activeBranchId } = useBranchStore();
  const { mutate: createQuote, isPending } = useCreateQuote();
  const [customizing, setCustomizing] = useState(false);
  const [calcSig, setCalcSig] = useState<string | null>(null);
  const [autoTried, setAutoTried] = useState(false);
  const [everCalculated, setEverCalculated] = useState(false);
  const quoteRef = useRef(quote);
  quoteRef.current = quote;

  // Every input that affects the server total. If any of these change after a
  // calculation, the old numbers are stale and must NOT be used — the user
  // must press Calculate/Recalculate so totals always come from the server.
  const pricingSig = JSON.stringify({
    trip: buildTrip(state),
    customerId: state.customerId,
    leadId: state.leadId,
    vehicleCategory: state.vehicleCategory,
    assetClass: state.assetClass,
    packageId: state.packageId,
    rateCardId: state.rateCardId,
    rateUnit: state.rateUnit,
    units: state.units,
    estimatedKm: state.estimatedKm,
    estimatedHours: state.estimatedHours,
    withDriver: state.withDriver,
    driverDays: driverDaysFor(state),
    driverCharge: state.driverCharge,
    toll: state.toll,
    parking: state.parking,
    airportFee: state.airportFee,
    nightCharge: state.nightCharge,
    taxRate: state.taxRate,
  });

  const calculate = () => {
    const sigAtClick = pricingSig;
    createQuote(
      quoteInputFromState(state, activeBranchId),
      {
        onSuccess: (q) => {
          setQuote(q);
          setCalcSig(sigAtClick);
          setEverCalculated(true);
          patch({ couponDiscount: 0 });
        },
      },
    );
  };

  // Auto-calculate once when landing on this step with a complete trip and no
  // price yet — numbers still come from the server via the same Calculate path.
  const canCalc = Boolean(state.pickup && state.drop);
  useEffect(() => {
    if (!autoTried && !quoteRef.current && canCalc && !isPending) {
      setAutoTried(true);
      calculate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoTried, canCalc]);

  // Invalidate stale server totals the moment any pricing input changes.
  useEffect(() => {
    if (quote && calcSig !== null && calcSig !== pricingSig) {
      setQuote(null);
      setCalcSig(null);
      patch({ couponDiscount: 0 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pricingSig]);

  const inputsChanged = everCalculated && !quote && !isPending;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm text-ink-soft">
          {trip.pickup || '—'} → {trip.drop || '—'} · {state.vehicleCategory}
          {state.withDriver ? '' : ' · self-drive'}
          {state.withDriver && <span> · driver × {driverDaysFor(state)} day(s)</span>}
        </p>
        <Button variant="secondary" size="sm" onClick={calculate} disabled={isPending || !state.pickup || !state.drop}>
          {isPending ? 'Calculating…' : quote ? 'Recalculate' : everCalculated ? 'Calculate price' : 'Calculate price'}
        </Button>
        {quote && (
          <Badge tone="ok">Server price · {quote.quoteNumber ?? 'calculated'} · via Calculate price</Badge>
        )}
        {quote && (
          <Button variant="ghost" size="sm" onClick={() => setStep(2)}>
            Edit vehicle & inputs
          </Button>
        )}
      </div>
      {!quote && !isPending && (
        <p role="status" className="rounded-md border border-line bg-[#f7f9f8] p-3 text-sm text-ink-soft">
          {inputsChanged
            ? 'Inputs changed — press “Calculate price” to fetch fresh server totals before continuing.'
            : 'No price yet — press “Calculate price” (totals always come from the server, never pre-filled).'}
        </p>
      )}
      <p className="text-xs text-ink-mute">
        Totals always come from the server — never computed locally. Custom tweaks below apply to
        this booking only; the master plan stays untouched.
      </p>

      <button
        type="button"
        aria-expanded={customizing}
        onClick={() => setCustomizing((v) => !v)}
        className="text-sm font-semibold text-brand-700 hover:underline"
      >
        {customizing ? 'Hide booking tweaks' : 'Customize for this booking (driver, toll, tax…)'}
      </button>
      {customizing && (
        <div className="grid grid-cols-2 gap-3 rounded-lg border border-line bg-[#f7f9f8] p-3 sm:grid-cols-3">
          <div>
            <label htmlFor="bw-c-driver" className="field-label">Driver charge (₹)</label>
            <Input id="bw-c-driver" type="number" min={0} value={state.driverCharge} onChange={(e) => patch({ driverCharge: e.target.value })} placeholder="Plan default" />
          </div>
          <div>
            <label htmlFor="bw-c-toll" className="field-label">Toll (₹)</label>
            <Input id="bw-c-toll" type="number" min={0} value={state.toll} onChange={(e) => patch({ toll: e.target.value })} placeholder="0" />
          </div>
          <div>
            <label htmlFor="bw-c-park" className="field-label">Parking (₹)</label>
            <Input id="bw-c-park" type="number" min={0} value={state.parking} onChange={(e) => patch({ parking: e.target.value })} placeholder="0" />
          </div>
          <div>
            <label htmlFor="bw-c-air" className="field-label">Airport fee (₹)</label>
            <Input id="bw-c-air" type="number" min={0} value={state.airportFee} onChange={(e) => patch({ airportFee: e.target.value })} placeholder="0" />
          </div>
          <div>
            <label htmlFor="bw-c-night" className="field-label">Night charge (₹)</label>
            <Input id="bw-c-night" type="number" min={0} value={state.nightCharge} onChange={(e) => patch({ nightCharge: e.target.value })} placeholder="0" />
          </div>
          <div>
            <label htmlFor="bw-c-tax" className="field-label">Tax %</label>
            <Input id="bw-c-tax" type="number" min={0} value={state.taxRate} onChange={(e) => patch({ taxRate: e.target.value })} placeholder="0" />
          </div>
        </div>
      )}

      {quote && (
        <ul className="rounded-lg border border-line bg-surface p-3 text-sm">
          {quote.lineItems.map((l, i) => (
            <li key={i} className="flex justify-between gap-4 py-0.5">
              <span className="text-ink-soft">{l.label}</span>
              <span className="font-medium">₹{Number(l.amount).toLocaleString()}</span>
            </li>
          ))}
          <li className="mt-2 flex justify-between border-t border-line pt-2 text-base font-bold">
            <span>Total</span>
            <span>₹{quote.total.toLocaleString()}</span>
          </li>
        </ul>
      )}
      {quote && quote.total <= 0 && (
        <p role="status" className="rounded-md bg-warn/10 p-3 text-sm font-medium text-warn">
          Total is ₹0 — pick a package or add KM/hour estimates, then recalculate.
        </p>
      )}
    </div>
  );
}

export function DiscountSection({ wizard }: { wizard: WizardApi }) {
  const { state, patch, quote, setQuote } = wizard;
  const { activeBranchId } = useBranchStore();
  const { mutate: validate, data, isPending: validating, reset } = useValidateCoupon();
  const { mutate: createQuote, isPending: pricing } = useCreateQuote();
  const busy = validating || pricing;

  const apply = () => {
    const code = state.coupon.trim();
    if (!code || !quote) return;
    validate(
      {
        code,
        // Coupons apply to the pre-tax subtotal, the same base the server uses.
        amount: quote.subtotal,
        customerId: state.customerId || undefined,
        vehicleCategory: state.vehicleCategory,
        packageId: state.packageId || undefined,
      },
      {
        onSuccess: (r) => {
          if (!r.eligible) {
            patch({ couponDiscount: 0 });
            return;
          }
          // Re-price a fresh server quote with the code. The quote snapshot is
          // what the booking later converts, so the discount cannot be edited.
          createQuote(
            { ...quoteInputFromState(state, activeBranchId), discountCode: code },
            {
              onSuccess: (q) => {
                setQuote(q);
                patch({ couponDiscount: Number((q as any).discount || r.discount) });
              },
              onError: () => patch({ couponDiscount: 0 }),
            },
          );
        },
        onError: () => patch({ couponDiscount: 0 }),
      },
    );
  };

  return (
    <div className="space-y-2">
      <label htmlFor="bw-coupon" className="field-label">Coupon (validated by server)</label>
      <div className="flex gap-2">
        <Input
          id="bw-coupon"
          value={state.coupon}
          onChange={(e) => {
            patch({ coupon: e.target.value, couponDiscount: 0 });
            reset();
            // A quote that already carries a discount is no longer valid once
            // the code changes; force a fresh server price.
            if (Number((quote as any)?.discount || 0) > 0) setQuote(null);
          }}
          placeholder="SAVE10"
          className="uppercase"
        />
        <Button variant="secondary" onClick={apply} disabled={busy || !state.coupon.trim() || !quote}>
          {busy ? '…' : 'Apply'}
        </Button>
      </div>
      {!quote && <p className="text-xs text-ink-mute">Calculate a price first.</p>}
      {data && (
        <p role="status" className="text-sm font-medium">
          {data.eligible ? (
            <Badge tone="ok">−₹{data.discount.toLocaleString()} before tax</Badge>
          ) : (
            <Badge tone="danger">{data.reason}</Badge>
          )}
        </p>
      )}
    </div>
  );
}
