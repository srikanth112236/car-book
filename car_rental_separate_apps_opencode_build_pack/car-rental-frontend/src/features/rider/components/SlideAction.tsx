import { useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';

interface SlideActionProps {
  label: string;
  onConfirm: () => void | Promise<void>;
  disabled?: boolean;
  tone?: 'emerald' | 'amber' | 'danger';
  testId?: string;
}

const TONE_CLASSES: Record<NonNullable<SlideActionProps['tone']>, { track: string; fill: string; thumb: string; text: string }> = {
  emerald: {
    track: 'bg-[#e6f4ee] border-[#9fd4bc]',
    fill: 'bg-[#005d42]/20',
    thumb: 'bg-[#005d42] text-white',
    text: 'text-[#005d42]',
  },
  amber: {
    track: 'bg-[#fef3c7] border-[#f59e0b]',
    fill: 'bg-[#d97706]/20',
    thumb: 'bg-[#b45309] text-white',
    text: 'text-[#92400e]',
  },
  danger: {
    track: 'bg-[#fee2e2] border-[#fca5a5]',
    fill: 'bg-[#dc2626]/20',
    thumb: 'bg-[#b91c1c] text-white',
    text: 'text-[#991b1b]',
  },
};

/**
 * Interactive slide-to-confirm control for Captain start/end ride actions.
 * Works smoothly with mouse drag, touch drag, and keyboard arrows.
 */
export function SlideAction({
  label,
  onConfirm,
  disabled = false,
  tone = 'emerald',
  testId,
}: SlideActionProps) {
  const [value, setValue] = useState(0);
  const confirmedRef = useRef(false);
  const styles = TONE_CLASSES[tone];

  const handleCommit = (next: number) => {
    if (disabled) {
      setValue(0);
      return;
    }
    if (next >= 88 && !confirmedRef.current) {
      confirmedRef.current = true;
      setValue(100);
      void Promise.resolve(onConfirm()).finally(() => {
        confirmedRef.current = false;
        setValue(0);
      });
    } else {
      setValue(0);
    }
  };

  return (
    <div
      className={`relative flex h-12 w-full select-none items-center overflow-hidden rounded-full border ${styles.track} ${disabled ? 'opacity-50' : ''}`}
      data-testid={testId}
    >
      <div
        className={`pointer-events-none absolute inset-y-0 left-0 transition-[width] duration-75 ${styles.fill}`}
        style={{ width: `${Math.max(value, 0)}%` }}
      />
      <span
        className={`pointer-events-none w-full text-center text-xs font-extrabold uppercase tracking-wide ${styles.text}`}
        style={{ opacity: Math.max(0.25, 1 - value / 90) }}
      >
        {label}
      </span>
      <div
        className={`pointer-events-none absolute left-1 flex h-10 w-10 items-center justify-center rounded-full shadow-md transition-[left] duration-75 ${styles.thumb}`}
        style={{ left: `calc(${value}% * 0.86 + 4px)` }}
      >
        <ChevronRight size={18} strokeWidth={2.8} />
      </div>
      <input
        type="range"
        min={0}
        max={100}
        value={value}
        disabled={disabled}
        aria-label={label}
        onChange={(e) => setValue(Number(e.target.value))}
        onMouseUp={(e) => handleCommit(Number((e.target as HTMLInputElement).value))}
        onTouchEnd={(e) => handleCommit(Number((e.target as HTMLInputElement).value))}
        onKeyUp={(e) => handleCommit(Number((e.target as HTMLInputElement).value))}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
      />
    </div>
  );
}
