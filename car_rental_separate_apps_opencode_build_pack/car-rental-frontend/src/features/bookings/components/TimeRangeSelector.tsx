import { useMemo } from 'react';

type Preset = 'thisWeek' | 'next7' | 'next14' | 'thisMonth';

interface TimeRangeSelectorProps {
  value: Preset;
  onChange: (preset: Preset) => void;
}

function getRange(preset: Preset): { from: Date; to: Date } {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  switch (preset) {
    case 'thisWeek': {
      const day = today.getDay();
      const mon = new Date(today);
      mon.setDate(today.getDate() - ((day + 6) % 7));
      const sun = new Date(mon);
      sun.setDate(mon.getDate() + 6);
      sun.setHours(23, 59, 59, 999);
      return { from: mon, to: sun };
    }
    case 'next7': {
      const end = new Date(today);
      end.setDate(today.getDate() + 6);
      end.setHours(23, 59, 59, 999);
      return { from: today, to: end };
    }
    case 'next14': {
      const end = new Date(today);
      end.setDate(today.getDate() + 13);
      end.setHours(23, 59, 59, 999);
      return { from: today, to: end };
    }
    case 'thisMonth': {
      const start = new Date(now.getFullYear(), now.getMonth(), 1);
      const end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
      return { from: start, to: end };
    }
  }
}

const PRESETS: { key: Preset; label: string }[] = [
  { key: 'thisWeek', label: 'This Week' },
  { key: 'next7', label: 'Next 7 Days' },
  { key: 'next14', label: 'Next 14 Days' },
  { key: 'thisMonth', label: 'This Month' },
];

export function TimeRangeSelector({ value, onChange }: TimeRangeSelectorProps) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs font-bold text-ink-mute uppercase tracking-wider flex items-center gap-1">
        <span className="text-sm">🗓️</span> Period:
      </span>
      <div className="inline-flex items-center p-1 bg-slate-100 rounded-xl border border-line/60 shadow-2xs">
        {PRESETS.map((p) => {
          const isActive = value === p.key;
          return (
            <button
              key={p.key}
              type="button"
              onClick={() => onChange(p.key)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                isActive
                  ? 'bg-white text-brand-700 shadow-xs ring-1 ring-black/5'
                  : 'text-ink-mute hover:text-ink hover:bg-slate-200/50'
              }`}
            >
              {p.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export { getRange };
export type { Preset };
