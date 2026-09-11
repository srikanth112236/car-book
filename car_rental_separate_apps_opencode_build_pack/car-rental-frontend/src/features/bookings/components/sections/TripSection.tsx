import { Input } from '@/shared/components/ui/Input';
import { DateTimePicker } from '@/shared/components/ui/DateTimePicker';
import type { WizardApi } from '@/features/bookings/hooks/useBookingWizard';

/**
 * Trip fields adapt to the booking type:
 * - one-way: pickup + drop + when
 * - round-trip / outstation / manual-custom: + return/end date
 * - airport transfer: + flight number
 * - local package / hourly: pickup + hours, drop optional
 */
export function TripSection({ wizard }: { wizard: WizardApi }) {
  const { state, patch } = wizard;
  const type = state.bookingType;
  const needsReturn = type === 'round-trip' || type === 'outstation';
  const needsEnd = needsReturn || type === 'manual/custom';
  const isAirport = type === 'airport transfer';
  const isLocal = type === 'local package' || type === 'hourly';

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <div>
        <label htmlFor="bw-pickup" className="field-label">Pickup *</label>
        <Input
          id="bw-pickup"
          value={state.pickup}
          onChange={(e) => patch({ pickup: e.target.value })}
          placeholder="Hyderabad Airport"
        />
      </div>
      <div>
        <label htmlFor="bw-drop" className="field-label">Drop{isLocal ? ' (optional for local)' : ' *'}</label>
        <Input
          id="bw-drop"
          value={state.drop}
          onChange={(e) => patch({ drop: e.target.value })}
          placeholder={isLocal ? 'Within city' : 'Vijayawada'}
        />
      </div>
      <div className={needsEnd || isAirport ? undefined : 'sm:col-span-2'}>
        <span className="field-label">{needsEnd && !needsReturn ? 'Start date & time' : 'Pickup date & time'}</span>
        <DateTimePicker id="bw-when" value={state.scheduledAt} onChange={(v) => patch({ scheduledAt: v })} />
      </div>
      {needsEnd && (
        <div>
          <span className="field-label">{needsReturn ? 'Return date & time *' : 'End date & time *'}</span>
          <DateTimePicker id="bw-return" value={state.returnAt} onChange={(v) => patch({ returnAt: v })} />
        </div>
      )}
      {isAirport && (
        <div>
          <label htmlFor="bw-flight" className="field-label">Flight number</label>
          <Input
            id="bw-flight"
            value={state.flightNumber}
            onChange={(e) => patch({ flightNumber: e.target.value })}
            placeholder="AI-202"
          />
        </div>
      )}
      {isLocal && (
        <p className="rounded-md bg-brand-50 p-3 text-sm text-brand-700 sm:col-span-2">
          Local {type === 'hourly' ? 'hourly' : 'package'} ride — set hours in the next step; billing follows the chosen plan.
        </p>
      )}
      <div className="sm:col-span-2">
        <label htmlFor="bw-notes" className="field-label">Trip notes</label>
        <Input
          id="bw-notes"
          value={state.notes}
          onChange={(e) => patch({ notes: e.target.value })}
          placeholder="Landmarks, passengers, preferences…"
        />
      </div>
    </div>
  );
}
