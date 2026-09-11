import { StatusBadge } from '@/shared/components/ui/Badge';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import type { WizardApi } from '@/features/bookings/hooks/useBookingWizard';

/** Final review — every number shown came from the backend. */
export function ConfirmationSection({ wizard }: { wizard: WizardApi }) {
  const { state, quote, booking } = wizard;
  const payable = quote ? Math.max(0, quote.total - state.couponDiscount - state.rewardValue) : 0;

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

  return (
    <dl className="space-y-2 rounded-lg border border-line bg-surface p-4 text-sm">
      <div className="flex justify-between gap-4"><dt className="text-ink-mute">Route</dt><dd className="font-medium">{state.pickup} → {state.drop}</dd></div>
      <div className="flex justify-between gap-4"><dt className="text-ink-mute">When</dt><dd className="font-medium">{state.scheduledAt ? new Date(state.scheduledAt).toLocaleString() : 'Now'}</dd></div>
      <div className="flex justify-between gap-4"><dt className="text-ink-mute">Category</dt><dd className="font-medium">{state.vehicleCategory}</dd></div>
      <div className="flex justify-between gap-4"><dt className="text-ink-mute">Quote</dt><dd className="font-medium">{quote ? `₹${quote.total.toLocaleString()}` : '—'}</dd></div>
      <div className="flex justify-between gap-4"><dt className="text-ink-mute">Coupon</dt><dd className="font-medium">−₹{state.couponDiscount.toLocaleString()}</dd></div>
      <div className="flex justify-between gap-4"><dt className="text-ink-mute">Rewards</dt><dd className="font-medium">−₹{state.rewardValue.toLocaleString()}</dd></div>
      <div className="flex justify-between border-t border-line pt-2 text-base font-bold"><dt>Payable</dt><dd>₹{payable.toLocaleString()}</dd></div>
      {state.payAmount && <div className="flex justify-between gap-4"><dt className="text-ink-mute">Collecting now</dt><dd className="font-medium">₹{Number(state.payAmount).toLocaleString()} via {state.payMethod}</dd></div>}
    </dl>
  );
}
