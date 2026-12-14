import { useEffect, useId, useState } from 'react';
import type { ReactNode } from 'react';
import { Modal } from '@/shared/components/ui/Modal';
import { Button } from '@/shared/components/ui/Button';

/**
 * Destructive or legally significant confirmation.
 *
 * - Never uses `window.confirm`.
 * - Optionally requires a written reason (minimum length).
 * - Keeps the primary action disabled until the requirement is met.
 */
export function ConfirmDanger({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  requireReason = false,
  reasonLabel = 'Reason',
  reasonHint,
  minReasonLength = 5,
  busy = false,
  onClose,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  requireReason?: boolean;
  reasonLabel?: string;
  reasonHint?: string;
  minReasonLength?: number;
  busy?: boolean;
  onClose: () => void;
  onConfirm: (reason?: string) => void;
}) {
  const [reason, setReason] = useState('');
  const inputId = useId();

  useEffect(() => {
    if (open) setReason('');
  }, [open]);

  const reasonTooShort = requireReason && reason.trim().length < minReasonLength;
  const blocked = busy || reasonTooShort;

  return (
    <Modal open={open} onClose={onClose} title={title}>
      <div className="space-y-4">
        <div className="text-sm text-ink-soft">{description}</div>

        {requireReason && (
          <div>
            <label htmlFor={inputId} className="field-label">
              {reasonLabel}
            </label>
            <textarea
              id={inputId}
              rows={3}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              className="w-full rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink focus:border-brand-500"
              placeholder="Recorded in the audit history"
            />
            <p className="mt-1 text-xs text-ink-mute">
              {reasonHint || `At least ${minReasonLength} characters. This is saved in the audit log.`}
            </p>
          </div>
        )}

        <div className="overlay-footer -mx-5 -mb-5 mt-2 sm:-mx-6 sm:-mb-6">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button variant="danger" loading={busy} disabled={blocked} onClick={() => onConfirm(reason.trim() || undefined)}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
