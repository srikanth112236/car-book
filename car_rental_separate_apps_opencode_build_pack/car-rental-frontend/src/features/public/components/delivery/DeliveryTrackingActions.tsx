import { useRef, useState } from 'react';
import { AlertTriangle, ShieldCheck } from 'lucide-react';
import { deliveryApi } from '../../api/deliveryApi';
import {
  deliveryErrorMessage,
  formatDeliveryMoney,
  generateDeliveryIdempotencyKey,
} from '../../lib/delivery-booking';
import {
  DELIVERY_CANCEL_REASONS,
  DELIVERY_DISPUTE_REASONS,
  DELIVERY_RATE_TAGS,
  canCancelDelivery,
  canOpenDeliveryDispute,
  canRateDelivery,
  parseDeliveryEvidenceRefs,
  validateDeliveryCancelForm,
  validateDeliveryDisputeForm,
  validateDeliveryRateForm,
} from '../../lib/delivery-tracking-view';
import type {
  DeliveryCancelReason,
  DeliveryDisputeReason,
  DeliveryTrackingResult,
} from '../../types/delivery';

type ActionKind = 'cancel' | 'dispute' | 'rate';
type NoteTone = 'success' | 'error' | 'info';

interface ActionNote {
  tone: NoteTone;
  message: string;
}

export interface DeliveryTrackingActionsProps {
  tracking: DeliveryTrackingResult;
  trackingToken: string;
  /** Apply optimistic patch then refresh verified tracking state from the server. */
  onUpdated: (patch: Partial<DeliveryTrackingResult>) => Promise<void> | void;
}

function stageLabel(stage: string | undefined): string {
  if (stage === 'before_assign') return 'before rider assigned';
  if (stage === 'after_assign_before_pickup') return 'after assignment before pickup';
  if (stage === 'after_pickup') return 'after pickup';
  return stage || 'current stage';
}

function cancellationSummary(cancellation: DeliveryTrackingResult['cancellation']): string | null {
  if (!cancellation) return null;
  const fee = formatDeliveryMoney(cancellation.cancellationFee ?? 0);
  const refundable = formatDeliveryMoney(cancellation.refundableAmount ?? 0);
  return [
    `Cancelled ${stageLabel(cancellation.stage)}`,
    `cancellation fee ${fee}`,
    `refundable ${refundable}`,
    cancellation.refundExecution === 'not_executed'
      ? 'no refund was executed by this endpoint'
      : cancellation.refundDisclosure,
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * Customer tracking actions (cancel / dispute / rate) wired to the real public
 * booking-action APIs with token scoping and Idempotency-Key. State is refreshed
 * from the verified tracking read model after every successful action.
 */
export function DeliveryTrackingActions({
  tracking,
  trackingToken,
  onUpdated,
}: DeliveryTrackingActionsProps) {
  const [activeAction, setActiveAction] = useState<ActionKind | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<ActionNote | null>(null);
  const actionKeyRef = useRef<string | null>(null);

  const [cancelReason, setCancelReason] = useState<DeliveryCancelReason>('changed_plan');
  const [cancelNote, setCancelNote] = useState('');
  const [disputeReason, setDisputeReason] = useState<DeliveryDisputeReason>('damaged');
  const [disputeDescription, setDisputeDescription] = useState('');
  const [disputeEvidence, setDisputeEvidence] = useState('');
  const [rateValue, setRateValue] = useState<number | null>(null);
  const [rateComment, setRateComment] = useState('');
  const [rateTags, setRateTags] = useState<string[]>([]);

  const cancelable = canCancelDelivery(tracking.status);
  const disputeable = canOpenDeliveryDispute(tracking.status, tracking.dispute);
  const rateable = canRateDelivery(tracking.status, tracking.rating);

  const openAction = (action: ActionKind) => {
    if (busy) return;
    if (activeAction === action) {
      setActiveAction(null);
      return;
    }
    setActiveAction(action);
    setNote(null);
    setCancelReason('changed_plan');
    setCancelNote('');
    setDisputeReason('damaged');
    setDisputeDescription('');
    setDisputeEvidence('');
    setRateValue(null);
    setRateComment('');
    setRateTags([]);
    // One idempotency key per opened form so retries of the same submission
    // cannot duplicate a cancel/dispute/rating while a new intent gets a new key.
    actionKeyRef.current = generateDeliveryIdempotencyKey();
  };

  const submitKey = (): string => {
    if (!actionKeyRef.current) actionKeyRef.current = generateDeliveryIdempotencyKey();
    return actionKeyRef.current;
  };

  const closeForm = () => {
    if (busy) return;
    setActiveAction(null);
    actionKeyRef.current = null;
  };

  const submitCancel = async () => {
    const validation = validateDeliveryCancelForm({ reason: cancelReason, note: cancelNote });
    if (validation) {
      setNote({ tone: 'error', message: validation });
      return;
    }
    setBusy(true);
    setNote(null);
    try {
      const response = await deliveryApi.cancelBooking(
        tracking.jobId,
        trackingToken,
        { reason: cancelReason, ...(cancelNote.trim() ? { note: cancelNote.trim() } : {}) },
        submitKey(),
      );
      const summary = cancellationSummary(response.cancellation);
      setNote({
        tone: 'success',
        message: `Booking ${response.jobNumber} cancelled (${response.status}). ${summary ?? 'Cancellation recorded.'}`,
      });
      setActiveAction(null);
      actionKeyRef.current = null;
      await onUpdated({
        status: response.status,
        ...(response.cancellation ? { cancellation: response.cancellation } : {}),
      });
    } catch (err) {
      setNote({ tone: 'error', message: deliveryErrorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  const submitDispute = async () => {
    const evidenceIds = parseDeliveryEvidenceRefs(disputeEvidence);
    const validation = validateDeliveryDisputeForm({
      reason: disputeReason,
      description: disputeDescription,
      evidenceIds,
    });
    if (validation) {
      setNote({ tone: 'error', message: validation });
      return;
    }
    setBusy(true);
    setNote(null);
    try {
      const ack = await deliveryApi.openDispute(
        tracking.jobId,
        trackingToken,
        {
          reason: disputeReason,
          description: disputeDescription.trim(),
          ...(evidenceIds.length ? { evidenceIds } : {}),
        },
        submitKey(),
      );
      setNote({
        tone: 'success',
        message: `Dispute ${ack.id} opened (${ack.status}). Support will review this delivery.`,
      });
      setActiveAction(null);
      actionKeyRef.current = null;
      await onUpdated({
        status: 'disputed',
        dispute: {
          disputeId: ack.id,
          activeDisputeId: ack.id,
          status: ack.status || 'open',
          reason: disputeReason,
          openedAt: new Date().toISOString(),
        },
      });
    } catch (err) {
      setNote({ tone: 'error', message: deliveryErrorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  const submitRating = async () => {
    const validation = validateDeliveryRateForm({
      rating: rateValue,
      comment: rateComment,
      tags: rateTags,
    });
    if (validation) {
      setNote({ tone: 'error', message: validation });
      return;
    }
    setBusy(true);
    setNote(null);
    try {
      const ack = await deliveryApi.rateBooking(
        tracking.jobId,
        trackingToken,
        {
          rating: Number(rateValue),
          ...(rateComment.trim() ? { comment: rateComment.trim() } : {}),
          ...(rateTags.length ? { tags: rateTags } : {}),
        },
        submitKey(),
      );
      setNote({
        tone: 'success',
        message: `Thanks — rating ${rateValue}/5 recorded for ${tracking.jobNumber}.` +
          (ack.message ? ` ${ack.message}.` : ''),
      });
      setActiveAction(null);
      actionKeyRef.current = null;
      await onUpdated({ rating: Number(rateValue), ratedAt: new Date().toISOString() });
    } catch (err) {
      setNote({ tone: 'error', message: deliveryErrorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  const toggleTag = (tag: string) => {
    setRateTags((current) =>
      current.includes(tag) ? current.filter((item) => item !== tag) : [...current, tag],
    );
  };

  return (
    <div
      data-testid="delivery-tracking-actions"
      className="rounded-2xl border border-[#eee8dc] bg-[#fbf9f4] p-4"
    >
      <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#6b746f]">
        <ShieldCheck size={12} aria-hidden className="text-[#0f5e4f]" /> Booking actions
      </div>
      <p className="mt-1.5 text-[11px] leading-relaxed text-[#6b746f]">
        Cancel, report an issue or rate this delivery using your secure tracking link. Each action is
        verified server-side and recorded against this booking only.
      </p>

      {tracking.cancellation ? (
        <p
          data-testid="delivery-cancellation-summary"
          className="mt-2.5 rounded-xl border border-[#e6c9c4] bg-[#fbeeeb] px-3 py-2 text-[11px] leading-relaxed text-[#8a2f25]"
        >
          {cancellationSummary(tracking.cancellation)}
        </p>
      ) : null}
      {tracking.dispute ? (
        <p
          data-testid="delivery-dispute-summary"
          className="mt-2.5 rounded-xl border border-[#f0d9a6] bg-[#fbf3e1] px-3 py-2 text-[11px] leading-relaxed text-[#7a5714]"
        >
          Dispute {tracking.dispute.disputeId ?? 'open'}
          {tracking.dispute.status ? ` · ${tracking.dispute.status.replace(/_/g, ' ')}` : ''}
          {tracking.dispute.reason ? ` · ${tracking.dispute.reason.replace(/_/g, ' ')}` : ''}
        </p>
      ) : null}
      {tracking.rating ? (
        <p
          data-testid="delivery-tracking-rating"
          className="mt-2.5 rounded-xl border border-[#b9dfc6] bg-[#eef8f1] px-3 py-2 text-[11px] font-semibold text-[#1f6b3a]"
        >
          Rated {tracking.rating}/5{tracking.ratedAt ? ` · ${tracking.ratedAt}` : ''}
        </p>
      ) : null}

      <div className="mt-2.5 flex flex-wrap gap-2">
        <button
          type="button"
          data-testid="delivery-action-cancel"
          onClick={() => openAction('cancel')}
          disabled={busy || !cancelable}
          aria-pressed={activeAction === 'cancel'}
          className="mk-tap inline-flex min-h-[36px] items-center rounded-full border border-[#ddd6c8] bg-white px-3 py-1.5 text-[11px] font-bold text-[#3d4944] disabled:cursor-not-allowed disabled:opacity-45"
        >
          {activeAction === 'cancel' ? 'Close cancel form' : 'Cancel booking'}
        </button>
        <button
          type="button"
          data-testid="delivery-action-dispute"
          onClick={() => openAction('dispute')}
          disabled={busy || !disputeable}
          aria-pressed={activeAction === 'dispute'}
          className="mk-tap inline-flex min-h-[36px] items-center rounded-full border border-[#ddd6c8] bg-white px-3 py-1.5 text-[11px] font-bold text-[#3d4944] disabled:cursor-not-allowed disabled:opacity-45"
        >
          {activeAction === 'dispute' ? 'Close dispute form' : 'Report an issue'}
        </button>
        <button
          type="button"
          data-testid="delivery-action-rate"
          onClick={() => openAction('rate')}
          disabled={busy || !rateable}
          aria-pressed={activeAction === 'rate'}
          className="mk-tap inline-flex min-h-[36px] items-center rounded-full border border-[#ddd6c8] bg-white px-3 py-1.5 text-[11px] font-bold text-[#3d4944] disabled:cursor-not-allowed disabled:opacity-45"
        >
          {activeAction === 'rate' ? 'Close rating form' : 'Rate delivery'}
        </button>
      </div>
      {!cancelable || !disputeable || !rateable ? (
        <p className="mt-2 text-[10px] leading-relaxed text-[#6b746f]">
          {!cancelable
            ? tracking.status.startsWith('cancelled')
              ? 'Cancellation is no longer available (already cancelled). '
              : 'Cancellation is available only before pickup. '
            : ''}
          {!disputeable
            ? tracking.status === 'disputed'
              ? 'A dispute is currently open for this delivery. '
              : 'Disputes can be opened after pickup or delivery. '
            : ''}
          {!rateable
            ? tracking.rating
              ? 'This delivery has already been rated.'
              : 'Rating becomes available after the delivery is completed.'
            : ''}
        </p>
      ) : null}

      {activeAction === 'cancel' ? (
        <form
          data-testid="delivery-action-form-cancel"
          className="mt-3 space-y-2 rounded-xl border border-[#eee8dc] bg-white p-3"
          onSubmit={(event) => {
            event.preventDefault();
            void submitCancel();
          }}
        >
          <p className="text-xs font-bold text-[#12201c]">Cancel this booking</p>
          <p className="text-[10px] leading-relaxed text-[#6b746f]">
            Cancellation fee and refund eligibility are calculated from the current stage. This
            endpoint records the snapshot and does not execute a payment refund.
          </p>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Cancellation reason">
            {DELIVERY_CANCEL_REASONS.map((option) => (
              <button
                key={option.value}
                type="button"
                data-testid={`delivery-cancel-reason-${option.value}`}
                aria-pressed={cancelReason === option.value}
                disabled={busy}
                onClick={() => setCancelReason(option.value)}
                className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold disabled:opacity-45 ${
                  cancelReason === option.value
                    ? 'border-[#8a2f25] bg-[#8a2f25] text-white'
                    : 'border-[#ddd6c8] bg-white text-[#555]'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
          <label className="block text-[11px] font-semibold text-[#555]">
            Cancellation note (optional)
            <input
              aria-label="Cancellation note"
              value={cancelNote}
              onChange={(event) => setCancelNote(event.target.value)}
              maxLength={500}
              disabled={busy}
              className="mt-1 w-full rounded-xl border border-[#e5e2dc] px-3 py-2 text-xs disabled:opacity-50"
              placeholder="Anything we should know? (max 500 chars)"
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              data-testid="delivery-action-confirm"
              disabled={busy}
              className="rounded-xl bg-[#8a2f25] px-3 py-1.5 text-[11px] font-bold text-white disabled:opacity-50"
            >
              {busy ? 'Cancelling…' : 'Confirm cancellation'}
            </button>
            <button
              type="button"
              data-testid="delivery-action-back"
              disabled={busy}
              onClick={closeForm}
              className="rounded-xl border border-[#ddd6c8] px-3 py-1.5 text-[11px] font-semibold text-[#555] disabled:opacity-50"
            >
              Back
            </button>
          </div>
        </form>
      ) : null}

      {activeAction === 'dispute' ? (
        <form
          data-testid="delivery-action-form-dispute"
          className="mt-3 space-y-2 rounded-xl border border-[#eee8dc] bg-white p-3"
          onSubmit={(event) => {
            event.preventDefault();
            void submitDispute();
          }}
        >
          <p className="text-xs font-bold text-[#12201c]">Report an issue with this delivery</p>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Dispute reason">
            {DELIVERY_DISPUTE_REASONS.map((option) => (
              <button
                key={option.value}
                type="button"
                data-testid={`delivery-dispute-reason-${option.value}`}
                aria-pressed={disputeReason === option.value}
                disabled={busy}
                onClick={() => setDisputeReason(option.value)}
                className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold disabled:opacity-45 ${
                  disputeReason === option.value
                    ? 'border-[#7a5714] bg-[#7a5714] text-white'
                    : 'border-[#ddd6c8] bg-white text-[#555]'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
          <label className="block text-[11px] font-semibold text-[#555]">
            What happened?
            <textarea
              aria-label="Dispute description"
              value={disputeDescription}
              onChange={(event) => setDisputeDescription(event.target.value)}
              maxLength={2000}
              rows={3}
              disabled={busy}
              className="mt-1 w-full rounded-xl border border-[#e5e2dc] px-3 py-2 text-xs disabled:opacity-50"
              placeholder="Describe the issue (5-2000 characters)"
            />
          </label>
          <label className="block text-[11px] font-semibold text-[#555]">
            Evidence references (optional)
            <input
              aria-label="Dispute evidence references"
              value={disputeEvidence}
              onChange={(event) => setDisputeEvidence(event.target.value)}
              maxLength={1200}
              disabled={busy}
              className="mt-1 w-full rounded-xl border border-[#e5e2dc] px-3 py-2 text-xs disabled:opacity-50"
              placeholder="Comma-separated references, e.g. photo_1, receipt_2"
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              data-testid="delivery-action-confirm"
              disabled={busy}
              className="rounded-xl bg-[#7a5714] px-3 py-1.5 text-[11px] font-bold text-white disabled:opacity-50"
            >
              {busy ? 'Submitting…' : 'Submit dispute'}
            </button>
            <button
              type="button"
              data-testid="delivery-action-back"
              disabled={busy}
              onClick={closeForm}
              className="rounded-xl border border-[#ddd6c8] px-3 py-1.5 text-[11px] font-semibold text-[#555] disabled:opacity-50"
            >
              Back
            </button>
          </div>
        </form>
      ) : null}

      {activeAction === 'rate' ? (
        <form
          data-testid="delivery-action-form-rate"
          className="mt-3 space-y-2 rounded-xl border border-[#eee8dc] bg-white p-3"
          onSubmit={(event) => {
            event.preventDefault();
            void submitRating();
          }}
        >
          <p className="text-xs font-bold text-[#12201c]">Rate this delivery</p>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Delivery rating">
            {[1, 2, 3, 4, 5].map((value) => (
              <button
                key={value}
                type="button"
                data-testid={`delivery-rate-option-${value}`}
                aria-pressed={rateValue === value}
                aria-label={`${value} star${value === 1 ? '' : 's'}`}
                disabled={busy}
                onClick={() => setRateValue(value)}
                className={`rounded-full border px-3 py-1 text-[11px] font-bold disabled:opacity-45 ${
                  rateValue === value
                    ? 'border-[#1f6b3a] bg-[#1f6b3a] text-white'
                    : 'border-[#ddd6c8] bg-white text-[#555]'
                }`}
              >
                {value}★
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Rating tags">
            {DELIVERY_RATE_TAGS.map((tag) => (
              <button
                key={tag}
                type="button"
                data-testid="delivery-rate-tag"
                aria-pressed={rateTags.includes(tag)}
                disabled={busy}
                onClick={() => toggleTag(tag)}
                className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold disabled:opacity-45 ${
                  rateTags.includes(tag)
                    ? 'border-[#1f6b3a] bg-[#eef8f1] text-[#1f6b3a]'
                    : 'border-[#ddd6c8] bg-white text-[#555]'
                }`}
              >
                {tag}
              </button>
            ))}
          </div>
          <label className="block text-[11px] font-semibold text-[#555]">
            Comment (optional)
            <textarea
              aria-label="Rating comment"
              value={rateComment}
              onChange={(event) => setRateComment(event.target.value)}
              maxLength={1000}
              rows={2}
              disabled={busy}
              className="mt-1 w-full rounded-xl border border-[#e5e2dc] px-3 py-2 text-xs disabled:opacity-50"
              placeholder="Tell us about the delivery (max 1000 chars)"
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              data-testid="delivery-action-confirm"
              disabled={busy}
              className="rounded-xl bg-[#1f6b3a] px-3 py-1.5 text-[11px] font-bold text-white disabled:opacity-50"
            >
              {busy ? 'Submitting…' : 'Submit rating'}
            </button>
            <button
              type="button"
              data-testid="delivery-action-back"
              disabled={busy}
              onClick={closeForm}
              className="rounded-xl border border-[#ddd6c8] px-3 py-1.5 text-[11px] font-semibold text-[#555] disabled:opacity-50"
            >
              Back
            </button>
          </div>
        </form>
      ) : null}

      {note ? (
        <div
          role={note.tone === 'error' ? 'alert' : 'status'}
          data-testid="delivery-tracking-action-note"
          data-tone={note.tone}
          className={`mt-2.5 flex items-start gap-1.5 rounded-xl border px-3 py-2 text-[11px] leading-relaxed ${
            note.tone === 'error'
              ? 'border-[#e6c9c4] bg-[#fbeeeb] text-[#8a2f25]'
              : note.tone === 'success'
                ? 'border-[#b9dfc6] bg-[#eef8f1] text-[#1f6b3a]'
                : 'border-[#f0d9a6] bg-[#fbf3e1] text-[#7a5714]'
          }`}
        >
          {note.tone === 'error' ? (
            <AlertTriangle size={12} aria-hidden className="mt-0.5 shrink-0" />
          ) : null}
          <span>{note.message}</span>
        </div>
      ) : null}
    </div>
  );
}
