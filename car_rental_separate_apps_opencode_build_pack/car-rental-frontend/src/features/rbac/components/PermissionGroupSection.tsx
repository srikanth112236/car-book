import { Switch } from '@/shared/components/ui/Switch';
import { type PermissionGroup, PERMISSION_LABELS } from './permission-groups';

export function PermissionGroupSection({
  group,
  selected,
  onToggle,
  disabled,
}: {
  group: PermissionGroup;
  selected: string[];
  onToggle: (permission: string) => void;
  disabled?: boolean;
}) {
  const activeCount = group.permissions.filter((p) => selected.includes(p)).length;
  const allOn = group.permissions.length > 0 && activeCount === group.permissions.length;

  const toggleGroup = () => {
    if (disabled) return;
    const missing = group.permissions.filter((p) => !selected.includes(p));
    if (missing.length === 0) {
      group.permissions.forEach((p) => onToggle(p));
    } else {
      missing.forEach((p) => onToggle(p));
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-slate-300">
      {/* Category Header with Master Toggle */}
      <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-3">
        <div className="flex items-center gap-2.5">
          <span className="text-xl leading-none">{group.icon || '📌'}</span>
          <div>
            <div className="flex items-center gap-2">
              <h4 className="text-sm font-bold text-slate-900">{group.label}</h4>
              <span className="px-2 py-0.5 text-[10px] font-extrabold rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                {activeCount} / {group.permissions.length} Enabled
              </span>
            </div>
            {group.description && <p className="text-xs text-slate-500">{group.description}</p>}
          </div>
        </div>

        {/* Master Category Toggle */}
        <div className="flex items-center gap-2 bg-emerald-50/60 px-3 py-1.5 rounded-lg border border-emerald-100">
          <span className="text-xs font-bold text-emerald-900">Enable All Category</span>
          <Switch
            checked={allOn}
            disabled={disabled}
            onCheckedChange={toggleGroup}
            aria-label={`Toggle all ${group.label}`}
          />
        </div>
      </div>

      {/* Permissions Grid with Pill Toggles & Friendly Labels */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {group.permissions.map((p) => {
          const isSelected = selected.includes(p);
          const meta = PERMISSION_LABELS[p] || { title: p, desc: 'System permission key' };

          return (
            <div
              key={p}
              onClick={() => !disabled && onToggle(p)}
              className={`flex items-start justify-between gap-3 p-2.5 rounded-xl border transition cursor-pointer select-none ${
                isSelected
                  ? 'bg-emerald-50/40 border-emerald-300/80 shadow-2xs'
                  : 'bg-slate-50/50 border-slate-200/80 hover:bg-slate-100/50'
              } ${disabled ? 'opacity-50 cursor-not-allowed' : ''}`}
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-bold text-slate-900 truncate">{meta.title}</span>
                  <code className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-200/60 text-slate-700">
                    {p}
                  </code>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-1">{meta.desc}</p>
              </div>

              <div className="shrink-0 pt-0.5">
                <Switch
                  checked={isSelected}
                  disabled={disabled}
                  onCheckedChange={() => !disabled && onToggle(p)}
                  aria-label={`Toggle ${meta.title}`}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
