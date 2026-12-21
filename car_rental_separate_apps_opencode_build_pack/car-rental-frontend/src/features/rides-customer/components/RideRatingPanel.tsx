import { useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, Star } from 'lucide-react';
import { Button } from '@/shared/components/ui/Button';
import { ridesCustomerApi } from '../api/rides-customer.api';
import {
  RIDE_RATING_TAGS,
  buildRatingPayload,
  formatRideDateTime,
  newRideIdempotencyKey,
  rideErrorMessage,
  validateRatingInput,
} from '../lib/rides-customer-view';
import type { RideView } from '../types';

export interface RideRatingPanelProps {
  ride: RideView;
  onRated: () => void | Promise<void>;
}

/**
 * Post-ride rating/review. One rating per completed/closed ride; the server
 * updates the rider aggregate and audits without storing comment text in the
 * audit payload. Comment text is never required.
 */
export function RideRatingPanel({ ride, onRated }: RideRatingPanelProps) {
  const [rating, setRating] = useState<number | null>(null);
  const [comment, setComment] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const keyRef = useRef<string | null>(null);

  const existingRating = Number(ride.rating);
  const hasRating = Number.isInteger(existingRating) && existingRating >= 1 && existingRating <= 5;

  if (hasRating) {
    return (
      <section
        data-testid="ride-rating-section"
        className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-5"
      >
        <h2 className="flex items-center gap-1.5 text-base font-bold text-ink">
          <Star size={17} aria-hidden className="fill-amber-400 text-amber-500" /> Your rating
        </h2>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="text-lg font-extrabold text-ink">{existingRating}/5</span>
          <div className="flex items-center gap-0.5" aria-hidden>
            {[1, 2, 3, 4, 5].map((n) => (
              <Star
                key={n}
                size={16}
                className={n <= existingRating ? 'fill-amber-400 text-amber-500' : 'text-slate-300'}
              />
            ))}
          </div>
          {ride.ratedAt ? (
            <span className="text-[11px] text-ink-soft">Submitted {formatRideDateTime(ride.ratedAt)}</span>
          ) : null}
        </div>
        {ride.ratingComment ? (
          <p className="mt-2 rounded-xl border border-emerald-200/70 bg-white/70 p-3 text-xs leading-relaxed text-ink-soft">
            “{ride.ratingComment}”
          </p>
        ) : null}
        {Array.isArray(ride.ratingTags) && ride.ratingTags.length > 0 ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {ride.ratingTags.map((tag) => (
              <span
                key={tag}
                className="rounded-full border border-emerald-200 bg-white/70 px-2.5 py-1 text-[10px] font-bold text-emerald-800"
              >
                {tag.replace(/_/g, ' ')}
              </span>
            ))}
          </div>
        ) : null}
        <p className="mt-2 text-[10px] leading-relaxed text-ink-mute">
          Ratings are stored once per ride and update the driver&apos;s aggregate rating. Your comment text is not copied
          into the audit log.
        </p>
      </section>
    );
  }

  const toggleTag = (value: string) => {
    if (busy) return;
    setTags((current) => (current.includes(value) ? current.filter((tag) => tag !== value) : [...current, value]));
  };

  const submit = async () => {
    if (busy) return;
    const validation = validateRatingInput({ rating, comment, tags });
    if (!validation.ok) {
      setError(Object.values(validation.errors).filter(Boolean).join(' '));
      return;
    }
    const key = keyRef.current ?? newRideIdempotencyKey('rides-rate');
    keyRef.current = key;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const ack = await ridesCustomerApi.rateRide(
        ride.rideId,
        buildRatingPayload({ rating: Number(rating), comment, tags }),
        key,
      );
      keyRef.current = null;
      setNotice(ack.message || 'Rating submitted. Thank you for the feedback.');
      await onRated();
    } catch (err) {
      setError(rideErrorMessage(err));
      const status = Number((err as any)?.status ?? 0);
      if (status >= 400 && status < 500) keyRef.current = null;
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      data-testid="ride-rating-section"
      className="rounded-2xl border border-line bg-surface p-5 shadow-card"
    >
      <h2 className="flex items-center gap-1.5 text-base font-bold text-ink">
        <Star size={17} aria-hidden className="text-amber-500" /> Rate your driver
      </h2>
      <p className="mt-0.5 text-[11px] leading-relaxed text-ink-soft">
        One rating per completed ride. Optional tags and a short review help keep the platform honest.
      </p>

      <fieldset disabled={busy} className="mt-4">
        <legend className="text-[11px] font-bold uppercase tracking-[0.1em] text-ink-mute">
          Rating (required)
        </legend>
        <div role="group" aria-label="Star rating" className="mt-2 flex flex-wrap items-center gap-1.5">
          {[1, 2, 3, 4, 5].map((value) => {
            const active = rating !== null && value <= rating;
            return (
              <button
                key={value}
                type="button"
                data-testid={`ride-rating-star-${value}`}
                aria-label={`${value} star${value === 1 ? '' : 's'}`}
                aria-pressed={rating === value}
                disabled={busy}
                onClick={() => {
                  setRating(value);
                  setError(null);
                }}
                className={`flex h-11 w-11 items-center justify-center rounded-xl border transition disabled:opacity-50 ${
                  active
                    ? 'border-amber-300 bg-amber-50 text-amber-500'
                    : 'border-line bg-surface text-slate-300 hover:border-amber-300'
                }`}
              >
                <Star size={20} aria-hidden className={active ? 'fill-amber-400' : ''} />
              </button>
            );
          })}
          <span className="ml-1 text-xs font-bold text-ink-soft">
            {rating ? `${rating}/5` : 'Tap a star'}
          </span>
        </div>
      </fieldset>

      <div className="mt-4">
        <div className="text-[11px] font-bold uppercase tracking-[0.1em] text-ink-mute">Tags (optional)</div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {RIDE_RATING_TAGS.map((tag) => {
            const active = tags.includes(tag.value);
            return (
              <button
                key={tag.value}
                type="button"
                data-testid={`ride-rating-tag-${tag.value}`}
                aria-pressed={active}
                disabled={busy || (!active && tags.length >= 10)}
                onClick={() => toggleTag(tag.value)}
                className={`inline-flex min-h-11 items-center rounded-full border px-3 text-xs font-bold transition disabled:opacity-45 ${
                  active
                    ? 'border-brand-600 bg-brand-600 text-white'
                    : 'border-line bg-surface text-ink-soft hover:border-brand-500 hover:text-brand-700'
                }`}
              >
                {tag.label}
              </button>
            );
          })}
        </div>
      </div>

      <label className="mt-4 block">
        <span className="mb-1 block text-[11px] font-bold uppercase tracking-[0.1em] text-ink-mute">
          Review (optional)
        </span>
        <textarea
          data-testid="ride-rating-comment"
          value={comment}
          maxLength={500}
          rows={3}
          disabled={busy}
          onChange={(event) => {
            setComment(event.target.value);
            setError(null);
          }}
          placeholder="What went well or what should we improve?"
          className="w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink outline-none placeholder:text-ink-mute focus:border-brand-500 focus:ring-2 focus:ring-brand-500/15 disabled:opacity-60"
        />
        <span className="mt-1 block text-right text-[10px] text-ink-mute">{comment.length}/500</span>
      </label>

      {error ? (
        <p
          role="alert"
          data-testid="ride-rating-error"
          className="mt-3 flex items-start gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-semibold text-rose-800"
        >
          <AlertTriangle size={13} aria-hidden className="mt-0.5 shrink-0" /> {error}
        </p>
      ) : null}
      {notice ? (
        <p
          role="status"
          data-testid="ride-rating-notice"
          className="mt-3 flex items-start gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] font-semibold text-emerald-800"
        >
          <CheckCircle2 size={13} aria-hidden className="mt-0.5 shrink-0" /> {notice}
        </p>
      ) : null}

      <div className="mt-4 border-t border-line/70 pt-4">
        <Button
          type="button"
          data-testid="ride-rating-submit"
          loading={busy}
          disabled={busy || rating === null}
          onClick={() => void submit()}
          className="min-h-11 min-w-40"
        >
          {busy ? (
            <>
              <Loader2 size={14} aria-hidden className="animate-spin" /> Submitting…
            </>
          ) : (
            'Submit rating'
          )}
        </Button>
      </div>
    </section>
  );
}
