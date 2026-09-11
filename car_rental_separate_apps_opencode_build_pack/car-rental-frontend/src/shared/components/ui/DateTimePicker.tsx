import { DatePicker } from './DatePicker';
import { TimePicker } from './TimePicker';

/**
 * Custom date+time picker. Value: "yyyy-MM-ddTHH:mm" (local).
 * Replaces native datetime-local everywhere.
 */
export function DateTimePicker({
  value,
  onChange,
  id,
}: {
  value: string;
  onChange: (v: string) => void;
  id?: string;
}) {
  const [date = '', time = '10:00'] = (value || '').split('T');
  const set = (d: string, t: string) => onChange(d ? `${d}T${t}` : '');

  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_12rem]">
      <DatePicker id={id} value={date} onChange={(d) => set(d, time)} />
      <TimePicker id={id ? `${id}-t` : undefined} value={time} onChange={(t) => set(date, t)} />
    </div>
  );
}
