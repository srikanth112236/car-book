import { Button } from '@/shared/components/ui/Button';
import { StatusPill } from './StatusPill';

/**
 * Maker-checker approval strip for a handover or any legal record.
 * Pending shows who submitted it and the single approval action;
 * approved shows the audit facts without further actions.
 */
export function ApprovalBar({
  state,
  label,
  submittedBy,
  submittedAt,
  approvedAt,
  hint,
  busy = false,
  onApprove,
}: {
  state: 'pending' | 'approved' | 'rejected';
  label: string;
  submittedBy?: string | null;
  submittedAt?: string | null;
  approvedAt?: string | null;
  hint?: string;
  busy?: boolean;
  onApprove?: () => void;
}) {
  if (state === 'approved') {
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-ok/25 bg-ok/5 px-4 py-3">
        <StatusPill tone="ok" dot>
          Approved
        </StatusPill>
        <span className="text-sm text-ink">
          {label}
          {approvedAt ? <span className="text-ink-mute"> · {approvedAt}</span> : null}
        </span>
      </div>
    );
  }

  if (state === 'rejected') {
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-danger/25 bg-danger/5 px-4 py-3">
        <StatusPill tone="danger" dot>
          Rejected
        </StatusPill>
        <span className="text-sm text-ink">{label}</span>
        {hint && <span className="text-xs text-ink-mute">{hint}</span>}
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warn/30 bg-warn/5 px-4 py-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <StatusPill tone="warn" dot>
            Waiting for approval
          </StatusPill>
          <span className="text-sm font-semibold text-ink">{label}</span>
        </div>
        <p className="mt-1 text-xs text-ink-soft">
          {submittedBy ? `Submitted by ${submittedBy}` : 'Submitted for review'}
          {submittedAt ? ` · ${submittedAt}` : ''}
          {hint ? ` · ${hint}` : ''}
        </p>
      </div>
      {onApprove && (
        <Button size="sm" loading={busy} onClick={onApprove}>
          Approve
        </Button>
      )}
    </div>
  );
}
