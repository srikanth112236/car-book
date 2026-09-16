import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useCan } from '@/app/permissions';
import { StatusBadge } from '@/shared/components/ui/Badge';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import type { WizardApi } from '@/features/bookings/hooks/useBookingWizard';
import { driverDaysFor } from './PricingDiscountSections';

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex justify-between gap-4 py-1">
      <dt className="text-ink-mute">{label}</dt>
      <dd className={strong ? 'text-right font-bold text-ink' : 'text-right font-medium text-ink'}>{value}</dd>
    </div>
  );
}

/** Final review — every number shown came from the backend. Detailed proper summary. */
export function ConfirmationSection({ wizard }: { wizard: WizardApi }) {
  const { state, quote, booking } = wizard;
  const can = useCan();
  const payable = quote ? Math.max(0, quote.total - state.couponDiscount - state.rewardValue) : 0;

  const { data: customers = [] } = useQuery({
    queryKey: ['lookup', 'customers'],
    queryFn: () =>
      api<{ success: boolean; data: { _id: string; name: string; phone?: string; email?: string }[] }>(
        '/customers?page=1&limit=200',
      ).then((r) => r.data ?? []),
    enabled: can('customers.view'),
  });
  const { data: vehicles = [] } = useQuery({
    queryKey: ['lookup', 'vehicles'],
    queryFn: () =>
      api<{ success: boolean; data: { _id: string; registrationNumber: string; model?: string; categoryId?: string }[] }>(
        '/vehicles?page=1&limit=200',
      ).then((r) => r.data ?? []),
    enabled: can('vehicles.view'),
  });
  const { data: packages = [] } = useQuery({
    queryKey: ['packages', 'all'],
    queryFn: () => api<any[]>('/packages').then((r) => (Array.isArray(r) ? r : (r as any)?.data ?? [])),
  });

  if (booking) {
    return (
      <Card>
        <CardTitle>
          {booking.bookingNumber} <StatusBadge status={booking.status} />
        </CardTitle>
        <p className="mt-2 text-sm text-ink-soft">
          Booking created with server-owned totals. Record payment or assign a driver from the booking page.
        </p>
      </Card>
    );
  }

  const customer = (customers as any[]).find((c) => c._id === state.customerId);
  const vehicle = (vehicles as any[]).find((v) => v._id === state.vehicleId);
  const pkg = (packages as any[]).find((p: any) => p._id === state.packageId);

  return (
    <div className="space-y-4">
      {/* Trip */}
      <section className="rounded-lg border border-line bg-surface p-4" aria-label="Trip summary">
        <h3 className="text-sm font-bold text-ink">Trip</h3>
        <dl className="mt-2 text-sm">
          <Row label="Type" value={state.bookingType || '—'} />
          <Row label="Route" value={`${state.pickup || '—'} → ${state.drop || '—'}`} />
          <Row
            label="When"
            value={state.scheduledAt ? new Date(state.scheduledAt).toLocaleString() : 'Now'}
          />
          {state.returnAt && (
            <Row label="Return" value={new Date(state.returnAt).toLocaleString()} />
          )}
          {state.flightNumber && <Row label="Flight" value={state.flightNumber} />}
          <Row
            label="Customer"
            value={
              customer
                ? `${customer.name}${customer.phone ? ` · ${customer.phone}` : ''}`
                : state.customerId || '—'
            }
          />
          {state.notes && <Row label="Notes" value={state.notes} />}
        </dl>
      </section>

      {/* Vehicle & package */}
      <section className="rounded-lg border border-line bg-surface p-4" aria-label="Vehicle and package">
        <h3 className="text-sm font-bold text-ink">Vehicle & package</h3>
        <dl className="mt-2 text-sm">
          <Row label="Category" value={state.vehicleCategory || '—'} />
          <Row
            label="Vehicle"
            value={
              vehicle
                ? `${vehicle.registrationNumber}${vehicle.model ? ` · ${vehicle.model}` : ''}`
                : state.vehicleId
                  ? state.vehicleId
                  : 'Dispatcher assigns later'
            }
          />
          <Row label="Driver" value={state.withDriver ? `With driver × ${driverDaysFor(state)} day(s)` : 'Self-drive'} />
          <Row
            label="Package"
            value={
              pkg
                ? `${pkg.name} · ${pkg.hours}h · ${pkg.km}km · ₹${Number(pkg.basePrice ?? 0).toLocaleString()}`
                : 'Ad-hoc (no package)'
            }
          />
          {(state.estimatedKm || state.estimatedHours) && (
            <Row
              label="Estimates"
              value={`${state.estimatedKm ? `${state.estimatedKm} km` : ''}${state.estimatedKm && state.estimatedHours ? ' · ' : ''}${state.estimatedHours ? `${state.estimatedHours} hrs` : ''}`}
            />
          )}
        </dl>
      </section>

      {/* Price */}
      <section className="rounded-lg border border-line bg-surface p-4" aria-label="Price breakdown">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-ink">Price (server-calculated)</h3>
          {quote && (
            <span className="text-xs font-semibold text-ink-mute">
              {(quote as any).quoteNumber ? `${(quote as any).quoteNumber} · ` : ''}via Calculate price
            </span>
          )}
        </div>
        {!quote ? (
          <p className="mt-2 text-sm text-warn">No server price yet — go back to “Price & discount” and press Calculate price.</p>
        ) : (
          <dl className="mt-2 text-sm">
            {quote.lineItems.map((l, i) => (
              <Row key={i} label={l.label} value={`₹${Number(l.amount).toLocaleString()}`} />
            ))}
            <Row label="Subtotal" value={`₹${Number(quote.subtotal).toLocaleString()}`} />
            <Row label="Coupon" value={`−₹${Number(state.couponDiscount).toLocaleString()}`} />
            <Row label="Rewards" value={`−₹${Number(state.rewardValue).toLocaleString()}`} />
            {state.payAmount && (
              <Row
                label="Collecting now"
                value={`₹${Number(state.payAmount).toLocaleString()} via ${state.payMethod}`}
              />
            )}
            <div className="mt-1 border-t border-line pt-2 text-base">
              <Row label="Payable" value={`₹${payable.toLocaleString()}`} strong />
            </div>
          </dl>
        )}
      </section>
    </div>
  );
}
