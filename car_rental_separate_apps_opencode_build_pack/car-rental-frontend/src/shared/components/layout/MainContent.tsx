import type { ReactNode } from 'react';

export function MainContent({ children }: { children: ReactNode }) {
  return (
    <main id="main-content" tabIndex={-1} className="flex-1 px-4 pb-10 pt-4 md:px-6">
      <div className="mx-auto w-full max-w-7xl space-y-5">{children}</div>
    </main>
  );
}
