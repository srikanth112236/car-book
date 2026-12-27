import { useState } from 'react';
import { NotificationOpsConsole } from '../components/NotificationOpsConsole';
import { RetentionEnginePanel } from '../components/RetentionEnginePanel';
import { InAppPromoStudio } from '../components/InAppPromoStudio';

export function SuperadminNotificationOpsPage() {
  const [tab, setTab] = useState<'ops' | 'retention' | 'promos'>('ops');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 border-b border-neutral-200 pb-3">
        <button
          type="button"
          onClick={() => setTab('ops')}
          className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${
            tab === 'ops'
              ? 'bg-neutral-900 text-white'
              : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200'
          }`}
        >
          Delivery Ops
        </button>
        <button
          type="button"
          onClick={() => setTab('retention')}
          className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${
            tab === 'retention'
              ? 'bg-neutral-900 text-white'
              : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200'
          }`}
        >
          Retention Engine (R1–R7)
        </button>
        <button
          type="button"
          onClick={() => setTab('promos')}
          className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${
            tab === 'promos'
              ? 'bg-neutral-900 text-white'
              : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200'
          }`}
        >
          Mobile Promo Studio
        </button>
      </div>

      {tab === 'ops' ? (
        <NotificationOpsConsole scope="platform" />
      ) : tab === 'retention' ? (
        <RetentionEnginePanel />
      ) : (
        <InAppPromoStudio />
      )}
    </div>
  );
}
