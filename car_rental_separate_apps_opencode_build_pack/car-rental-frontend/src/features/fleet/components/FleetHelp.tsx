import { useState, type ReactNode } from 'react';
import { Modal } from '@/shared/components/ui/Modal';

export type HelpSection = {
  heading: string;
  body: string;
};

export type HelpContent = {
  title: string;
  intro: string;
  sections: HelpSection[];
};

/** Small “i” button that opens a plain-English explanation of the page. */
export function FleetHelp({ content }: { content: HelpContent }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="What is this page?"
        aria-label={`Explain ${content.title}`}
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-xs font-bold text-brand-700 transition hover:border-brand-500 hover:bg-brand-50"
      >
        i
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={content.title}>
        <p className="text-sm text-ink-soft">{content.intro}</p>
        <div className="mt-4 space-y-4">
          {content.sections.map((section) => (
            <div key={section.heading}>
              <h3 className="text-sm font-bold text-ink">{section.heading}</h3>
              <p className="mt-0.5 text-sm text-ink-soft">{section.body}</p>
            </div>
          ))}
        </div>
        <p className="mt-5 rounded-lg bg-brand-50 p-3 text-xs text-ink-soft">
          Only people with the right access can see or change what is on this page.
        </p>
      </Modal>
    </>
  );
}

/** Fleet page heading with an always-visible help button. */
export function FleetPageHeader({
  title,
  description,
  actions,
  help,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  help?: HelpContent;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <h1 className="text-xl font-bold tracking-tight text-ink md:text-2xl">{title}</h1>
          {help && <FleetHelp content={help} />}
        </div>
        {description && <p className="mt-1 max-w-3xl text-sm text-ink-soft">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Inline “what this means” note used under dense tables. */
export function FleetNote({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-lg border border-line bg-brand-50/40 px-3 py-2 text-xs text-ink-soft">{children}</p>
  );
}
