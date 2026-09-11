import { PERMISSION_GROUPS } from './permission-groups';
import { PermissionGroupSection } from './PermissionGroupSection';

/** Permission matrix split by domain groups — never one mega file. */
export function PermissionMatrix({
  selected,
  onToggle,
  disabled,
}: {
  selected: string[];
  onToggle: (permission: string) => void;
  disabled?: boolean;
}) {
  const allPermissions = PERMISSION_GROUPS.flatMap((g) => g.permissions);
  const totalCount = allPermissions.length;
  const selectedCount = selected.length;

  return (
    <div className="space-y-4">
      {/* Master Status & Control Bar */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 bg-gradient-to-r from-emerald-900 to-teal-900 p-4 rounded-2xl text-white shadow-md">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-lg">🔐</span>
            <h3 className="text-sm font-extrabold text-white">Granular Permission Matrix</h3>
            <span className="px-2.5 py-0.5 text-xs font-black rounded-full bg-emerald-400 text-slate-950">
              {selectedCount} / {totalCount} Granted
            </span>
          </div>
          <p className="text-xs text-emerald-200/90 mt-0.5">
            Configure feature toggles per domain module. Changes apply immediately to assigned staff accounts.
          </p>
        </div>
      </div>

      {/* Domain Category Cards */}
      <div className="space-y-3.5">
        {PERMISSION_GROUPS.map((g) => (
          <PermissionGroupSection
            key={g.label}
            group={g}
            selected={selected}
            onToggle={onToggle}
            disabled={disabled}
          />
        ))}
      </div>
    </div>
  );
}
