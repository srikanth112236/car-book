import { cn } from '@/lib/cn';
import { Button } from '@/shared/components/ui/Button';
import { CustomerSection } from './sections/CustomerSection';
import { TripSection } from './sections/TripSection';
import { PackageSection, VehicleSection } from './sections/VehiclePackageSections';
import { DiscountSection, PricingSection } from './sections/PricingDiscountSections';
import { PaymentSection, RewardsSection } from './sections/RewardsPaymentSections';
import { ConfirmationSection } from './sections/ConfirmationSection';
import { WIZARD_STEPS, type WizardApi } from '@/features/bookings/hooks/useBookingWizard';
import { useCan } from '@/app/permissions';

function StepChrome({ index, label, active, done }: { index: number; label: string; active: boolean; done: boolean }) {
  return (
    <li className="flex items-center gap-2" aria-current={active ? 'step' : undefined}>
      <span
        aria-hidden="true"
        className={cn(
          'flex h-8 w-8 items-center justify-center rounded-full text-sm font-bold',
          done ? 'bg-ok text-white' : active ? 'bg-brand-600 text-white' : 'bg-ink-mute/20 text-ink-soft',
        )}
      >
        {done ? '✓' : index + 1}
      </span>
      <span className={cn('hidden text-sm font-medium sm:block', active ? 'text-ink' : 'text-ink-mute')}>{label}</span>
    </li>
  );
}

export function BookingWizard({
  wizard,
  onConfirm,
  confirming,
}: {
  wizard: WizardApi;
  onConfirm: () => void;
  confirming: boolean;
}) {
  const can = useCan();
  const { step, setStep, canNext, blockReason } = wizard;
  const last = step === WIZARD_STEPS.length - 1;

  return (
    <div className="space-y-5">
      <ol className="card flex flex-wrap gap-x-5 gap-y-2 p-4" aria-label="Booking steps">
        {WIZARD_STEPS.map((label, i) => (
          <StepChrome key={label} index={i} label={label} active={i === step} done={i < step} />
        ))}
      </ol>

      <div className="card p-4 md:p-5">
        {step === 0 && <CustomerSection wizard={wizard} />}
        {step === 1 && <TripSection wizard={wizard} />}
        {step === 2 && (
          <div className="space-y-5">
            <VehicleSection wizard={wizard} />
            <PackageSection wizard={wizard} />
          </div>
        )}
        {step === 3 && (
          <div className="space-y-5">
            <PricingSection wizard={wizard} />
            <DiscountSection wizard={wizard} />
          </div>
        )}
        {step === 4 && (
          <div className="space-y-5">
            <RewardsSection wizard={wizard} />
            <PaymentSection wizard={wizard} />
          </div>
        )}
        {step === 5 && <ConfirmationSection wizard={wizard} />}
      </div>

      <div className="sticky bottom-0 flex justify-between gap-2 rounded-lg border border-line bg-surface p-3 shadow-card">
        <Button variant="secondary" disabled={step === 0} onClick={() => setStep(step - 1)}>
          Back
        </Button>
        {last ? (
          <Button onClick={onConfirm} loading={confirming} disabled={!can('bookings.create')}>
            Confirm booking
          </Button>
        ) : (
          <span className="flex flex-col items-end gap-1">
            {blockReason && <span className="text-xs font-medium text-warn">{blockReason}</span>}
            <Button disabled={!canNext} onClick={() => setStep(step + 1)}>
              Continue
            </Button>
          </span>
        )}
      </div>
    </div>
  );
}
