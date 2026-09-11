import { Select } from './Select';

const HOURS = Array.from({ length: 24 }, (_, h) => {
  const suffix = h < 12 ? 'AM' : 'PM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return { value: String(h).padStart(2, '0'), label: `${h12} ${suffix}` };
});

const MINUTES = ['00', '15', '30', '45'].map((m) => ({ value: m, label: `:${m}` }));

/**
 * Custom time picker (hour + minute dropdowns, no native input).
 * Value: "HH:mm" 24h.
 */
export function TimePicker({ value, onChange, id }: { value: string; onChange: (v: string) => void; id?: string }) {
  const [hh = '10', mm = '00'] = (value || '').split(':');
  const set = (h: string, m: string) => onChange(`${h}:${m}`);
  return (
    <div className="flex gap-2">
      <Select
        id={id ? `${id}-h` : undefined}
        value={HOURS.some((o) => o.value === hh) ? hh : '10'}
        onChange={(h) => set(h, mm)}
        options={HOURS}
        className="flex-1"
      />
      <Select
        id={id ? `${id}-m` : undefined}
        value={MINUTES.some((o) => o.value === mm) ? mm : '00'}
        onChange={(m) => set(hh, m)}
        options={MINUTES}
        className="w-24"
      />
    </div>
  );
}
