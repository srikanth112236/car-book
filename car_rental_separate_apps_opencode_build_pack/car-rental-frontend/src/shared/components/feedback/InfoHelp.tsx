import { useState, type ReactNode } from 'react';
import { Modal } from '@/shared/components/ui/Modal';

export type InfoSection = { heading: string; body: string };

/** Small “i” button that opens a plain-English explanation. */
export function InfoHelp({
  title,
  intro,
  sections,
}: {
  title: string;
  intro: string;
  sections: InfoSection[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="What is this page?"
        aria-label={`Explain ${title}`}
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-xs font-bold text-brand-700 transition hover:border-brand-500 hover:bg-brand-50"
      >
        i
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={title}>
        <p className="text-sm text-ink-soft">{intro}</p>
        <div className="mt-4 space-y-4">
          {sections.map((section) => (
            <div key={section.heading}>
              <h3 className="text-sm font-bold text-ink">{section.heading}</h3>
              <p className="mt-0.5 text-sm text-ink-soft">{section.body}</p>
            </div>
          ))}
        </div>
        <p className="mt-5 rounded-lg bg-brand-50 p-3 text-xs text-ink-soft">
          Only people with the right access can record or change a handover.
        </p>
      </Modal>
    </>
  );
}

/** Page heading with an info button. */
export function InfoHeader({
  title,
  description,
  actions,
  help,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  help?: { title: string; intro: string; sections: InfoSection[] };
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <h1 className="text-xl font-bold tracking-tight text-ink md:text-2xl">{title}</h1>
          {help && <InfoHelp {...help} />}
        </div>
        {description && <p className="mt-1 max-w-3xl text-sm text-ink-soft">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
