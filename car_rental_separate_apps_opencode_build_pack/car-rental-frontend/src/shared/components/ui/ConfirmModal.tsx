import { Modal } from './Modal';
import { Button } from './Button';

interface ConfirmModalProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title?: string;
  description?: string;
  confirmText?: string;
  cancelText?: string;
  variant?: 'danger' | 'warning' | 'primary';
  loading?: boolean;
}

export function ConfirmModal({
  open,
  onClose,
  onConfirm,
  title = 'Are you sure?',
  description = 'This action cannot be undone. Please confirm to proceed.',
  confirmText = 'Confirm',
  cancelText = 'Cancel',
  variant = 'danger',
  loading = false,
}: ConfirmModalProps) {
  const handleConfirm = async () => {
    if (loading) return;
    await onConfirm();
  };

  const btnVariantClass =
    variant === 'danger'
      ? 'bg-rose-600 hover:bg-rose-700 text-white'
      : variant === 'warning'
        ? 'bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold'
        : 'bg-teal-600 hover:bg-teal-700 text-white';

  return (
    <Modal open={open} onClose={onClose} title={title}>
      <div className="space-y-4 pt-1">
        <p className="text-xs text-slate-600 leading-relaxed">{description}</p>
        <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
          <Button
            type="button"
            variant="secondary"
            onClick={onClose}
            disabled={loading}
            className="text-xs font-semibold px-4 py-2"
          >
            {cancelText}
          </Button>
          <Button
            type="button"
            onClick={handleConfirm}
            loading={loading}
            disabled={loading}
            className={`text-xs font-bold px-4 py-2 rounded-xl transition ${btnVariantClass}`}
          >
            {confirmText}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
