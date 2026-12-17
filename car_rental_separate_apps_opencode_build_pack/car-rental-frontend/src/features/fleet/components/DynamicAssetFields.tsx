import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';

const SKIP_KEYS = new Set(['seats', 'fuelType', 'transmission']);

interface DynamicAssetFieldsProps {
  schema: Record<string, any> | null;
  values: Record<string, any>;
  onChange: (key: string, value: any) => void;
  idPrefix?: string;
  description?: string;
}

/**
 * Renders class-specific fields from the backend asset-class registry schema.
 * The same schema validates the payload on the server.
 */
export function DynamicAssetFields({
  schema,
  values,
  onChange,
  idPrefix = 'attr',
  description,
}: DynamicAssetFieldsProps) {
  const properties = schema?.properties ?? {};
  const requiredKeys: string[] = Array.isArray(schema?.required) ? schema!.required : [];
  const entries = Object.entries<any>(properties).filter(([key]) => !SKIP_KEYS.has(key));
  if (!entries.length) return null;

  return (
    <div className="space-y-3">
      <div>
        <p className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
          Class-specific specifications
        </p>
        <p className="text-[11px] text-slate-400">
          {description ?? 'Fields required for this asset class. Validation matches the server registry.'}
        </p>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {entries.map(([key, prop]) => {
          const label = prop.label || key;
          const required = requiredKeys.includes(key);
          const value = values[key];

          if (prop.type === 'boolean') {
            return (
              <label key={key} className="flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm">
                <input
                  type="checkbox"
                  checked={value === true}
                  onChange={(e) => onChange(key, e.target.checked)}
                />
                <span className="font-medium text-slate-700">{label}</span>
              </label>
            );
          }

          if (prop.enum) {
            return (
              <div key={key}>
                <label htmlFor={`${idPrefix}-${key}`} className="field-label">
                  {label}{required ? ' *' : ''}
                </label>
                <Select
                  id={`${idPrefix}-${key}`}
                  placeholder={`Select ${label}`}
                  value={value ?? ''}
                  onChange={(v) => onChange(key, v)}
                  options={prop.enum.map((v: string) => ({ value: v, label: v }))}
                />
              </div>
            );
          }

          if (prop.type === 'array') {
            return (
              <div key={key}>
                <label htmlFor={`${idPrefix}-${key}`} className="field-label">
                  {label}{required ? ' *' : ''}
                </label>
                <Input
                  id={`${idPrefix}-${key}`}
                  placeholder="Comma-separated values"
                  value={Array.isArray(value) ? value.join(', ') : ''}
                  onChange={(e) =>
                    onChange(
                      key,
                      e.target.value
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean),
                    )
                  }
                />
              </div>
            );
          }

          if (prop.type === 'number') {
            return (
              <div key={key}>
                <label htmlFor={`${idPrefix}-${key}`} className="field-label">
                  {label}{required ? ' *' : ''}
                </label>
                <Input
                  id={`${idPrefix}-${key}`}
                  type="number"
                  step={prop.maximum && prop.maximum <= 10 ? '0.1' : '1'}
                  min={prop.minimum}
                  max={prop.maximum}
                  value={value ?? ''}
                  onChange={(e) => onChange(key, e.target.value === '' ? undefined : Number(e.target.value))}
                />
                {(prop.minimum !== undefined || prop.maximum !== undefined) && (
                  <p className="mt-1 text-[10.5px] text-slate-400">
                    {prop.minimum !== undefined ? `Min ${prop.minimum}` : ''}
                    {prop.minimum !== undefined && prop.maximum !== undefined ? ' · ' : ''}
                    {prop.maximum !== undefined ? `Max ${prop.maximum}` : ''}
                  </p>
                )}
              </div>
            );
          }

          return (
            <div key={key}>
              <label htmlFor={`${idPrefix}-${key}`} className="field-label">
                {label}{required ? ' *' : ''}
              </label>
              <Input
                id={`${idPrefix}-${key}`}
                value={value ?? ''}
                maxLength={prop.maxLength}
                onChange={(e) => onChange(key, e.target.value)}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
