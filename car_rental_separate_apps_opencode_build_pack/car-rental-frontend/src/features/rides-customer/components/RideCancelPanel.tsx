import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Loader2, XCircle } from 'lucide-react';
import { Button } from '@/shared/components/ui/Button';
import { ridesCustomerApi } from '../api/rides-customer.api';
import {
  RIDE_CANCEL_REASONS,
  newRideIdempotencyKey,
  rideErrorMessage,
  validateCancelInput,
} from '../lib/rides-customer-view';
import type { RideCancellationResult, RideView } from '../types';
import type { RidesOfflineAction } from '@/shared/lib/rides-offline-queue';
import {
  enqueueCustomerCancelRideAction,
  isRideOfflineNetworkFailure,
} from '@/shared/lib/rides-offline-actions';

export interface RideCancelPanelProps {
  ride: RideView;
  onCancelled: (result: RideCancellationResult) => void | Promise<void>;
  onQueued?: (action: RidesOfflineAction) => void | Promise<void>;
}

/**
 * Cancel-with-reason form. Sends the chosen reason + optional note with an
 * Idempotency-Key and surfaces the exact server fee/refund snapshot; it never
 * computes a cancellation fee locally.
 */
export function RideCancelPanel({ ride, onCancelled, onQueued }: RideCancelPanelProps) {
  const [open, setOpen] = useState(false);
  const [reasonCode, setReasonCode] = useState<string>(RIDE_CANCEL_REASONS[0].code);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keyRef = useRef<string | null>(null);
  const openButtonRef = useRef<HTMLButtonElement | null>(null);
  const firstReasonRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const frame =
      typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'
        ? window.requestAnimationFrame(() => firstReasonRef.current?.focus())
        : window.setTimeout(() => firstReasonRef.current?.focus(), 0);
    return () => {
      if (typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(frame as number);
      } else {
        window.clearTimeout(frame as number);
      }
    };
  }, [open]);

  const restoreOpenFocus = () => {
    if (typeof window === 'undefined') return;
    const focus = () => openButtonRef.current?.focus();
    if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(focus);
    else window.setTimeout(focus, 0);
  };

  const openForm = () => {
    if (busy) return;
    setOpen(true);
    setError(null);
    keyRef.current = newRideIdempotencyKey('rides-cancel');
  };

  const closeForm = () => {
    if (busy) return;
    setOpen(false);
    setError(null);
    keyRef.current = null;
    restoreOpenFocus();
  };

  const submit = async () => {
    if (busy) return;
    const validation = validateCancelInput({ reasonCode, note });
    if (!validation.ok) {
      setError(Object.values(validation.errors).filter(Boolean).join(' '));
      return;
    }
    const key = keyRef.current ?? newRideIdempotencyKey('rides-cancel');
    keyRef.current = key;
    setBusy(true);
    setError(null);
    const body = {
      reasonCode: reasonCode.trim(),
      ...(note.trim() ? { note: note.trim() } : {}),
    };
    try {
      const result = await ridesCustomerApi.cancelRide(ride.rideId, body, key);
      keyRef.current = null;
      setOpen(false);
      setNote('');
      restoreOpenFocus();
      await onCancelled(result);
    } catch (err) {
      if (isRideOfflineNetworkFailure(err)) {
        try {
          const queued = enqueueCustomerCancelRideAction(ride.rideId, body, key);
          keyRef.current = null;
          setOpen(false);
          setNote('');
          setError(null);
          restoreOpenFocus();
          await onQueued?.(queued);
          return;
        } catch (queueError: any) {
          setError(String(queueError?.message || 'Cancellation could not be saved offline.'));
          return;
        }
      }
      setError(rideErrorMessage(err));
      const status = Number((err as any)?.status ?? 0);
      if (status >= 400 && status < 500) keyRef.current = null;
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      data-testid="ride-cancel-section"
      className="rounded-2xl border border-rose-200 bg-rose-50/40 p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-1.5 text-sm font-bold text-ink">
            <XCircle size={15} aria-hidden className="text-rose-700" /> Cancel this ride
          </h2>
          <p className="mt-1 text-[11px] leading-relaxed text-ink-soft">
            Choose a reason before cancelling. Any fee or refund is computed by the server from the zone policy and GPS
            evidence, then shown to you exactly.
          </p>
        </div>
        {!open ? (
          <Button
            ref={openButtonRef}
            type="button"
            variant="secondary"
            size="sm"
            data-testid="ride-cancel-open"
            onClick={openForm}
            className="min-h-11 border-rose-200 text-rose-800 hover:border-rose-400 hover:text-rose-900"
          >
            Cancel ride
          </Button>
        ) : null}
      </div>

      {open ? (
        <form
          className="mt-3 space-y-3"
          aria-busy={busy}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <fieldset disabled={busy}>
            <legend className="text-[11px] font-bold uppercase tracking-[0.1em] text-ink-mute">
              Cancellation reason
            </legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {RIDE_CANCEL_REASONS.map((reason, index) => {
                const active = reasonCode === reason.code;
                return (
                  <label
                    key={reason.code}
                    className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                      active
                        ? 'border-rose-500 bg-white text-rose-900'
                        : 'border-line bg-white/70 text-ink-soft hover:border-rose-300'
                    }`}
                  >
                    <input
                      ref={index === 0 ? firstReasonRef : undefined}
                      type="radio"
                      name="ride-cancel-reason"
                      value={reason.code}
                      checked={active}
                      data-testid={`ride-cancel-reason-${reason.code}`}
                      onChange={() => setReasonCode(reason.code)}
                      className="h-4 w-4 accent-rose-600"
                    />
                    <span>{reason.label}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <label className="block">
            <span className="mb-1 block text-[11px] font-bold uppercase tracking-[0.1em] text-ink-mute">
              Note (optional)
            </span>
            <textarea
              data-testid="ride-cancel-note"
              value={note}
              maxLength={500}
              rows={2}
              disabled={busy}
              onChange={(event) => setNote(event.target.value)}
              placeholder="Anything the driver or support should know"
              className="w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink outline-none placeholder:text-ink-mute focus:border-rose-400 focus:ring-2 focus:ring-rose-500/15 disabled:opacity-60"
            />
            <span className="mt-1 block text-right text-[10px] text-ink-mute">{note.length}/500</span>
          </label>

          {error ? (
            <p
              role="alert"
              data-testid="ride-cancel-error"
              className="flex items-start gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-semibold text-rose-800"
            >
              <AlertTriangle size={13} aria-hidden className="mt-0.5 shrink-0" /> {error}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="submit"
              size="sm"
              data-testid="ride-cancel-submit"
              disabled={busy}
              className="min-h-11 bg-rose-700 hover:bg-rose-800"
            >
              {busy ? <Loader2 size={14} aria-hidden className="animate-spin" /> : null}
              {busy ? 'Cancelling…' : 'Confirm cancellation'}
            </Button>
            <Button type="button" variant="ghost" size="sm" data-testid="ride-cancel-close" disabled={busy} onClick={closeForm} className="min-h-11">
              Keep ride
            </Button>
          </div>
        </form>
      ) : null}
    </section>
  );
}
