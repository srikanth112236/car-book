import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { useCan } from '@/app/permissions';
import { useVehicleMutation } from '@/features/fleet/hooks/useFleet';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { DatePicker } from '@/shared/components/ui/DatePicker';
import { Badge } from '@/shared/components/ui/Badge';
import type { Vehicle } from '@/features/fleet/types';

const schema = z.object({
  type: z.string().min(1, 'Type is required'),
  number: z.string().optional(),
  expiry: z.string().optional(),
  fileRef: z.string().optional(),
});

const TYPES = ['RC', 'Insurance', 'Permit', 'Fitness', 'PUC', 'Tax', 'Other'];

import { FileUpload } from '@/shared/components/ui/FileUpload';

function expiryTone(expiry?: string): 'ok' | 'warn' | 'danger' | 'neutral' {
  if (!expiry) return 'neutral';
  const days = (new Date(expiry).getTime() - Date.now()) / 86400000;
  if (days < 0) return 'danger';
  if (days <= 30) return 'warn';
  return 'ok';
}

function fileLabel(fileRef?: string) {
  if (!fileRef) return null;
  return fileRef.split('/').pop();
}

export function VehicleDocuments({ vehicle }: { vehicle: Vehicle }) {
  const can = useCan();
  const { mutateDocument } = useVehicleMutation();
  const { register, control, handleSubmit, reset, setValue, formState: { errors } } = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { type: 'Insurance' },
  });

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Card>
        <CardTitle>Documents ({vehicle.documents.length})</CardTitle>
        <ul className="mt-3 space-y-2">
          {vehicle.documents.map((d, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2 rounded-md border border-line p-3 text-sm">
              <span className="font-semibold">{d.type}</span>
              {d.number && <span className="font-mono text-xs text-ink-soft">{d.number}</span>}
              {d.fileRef ? (
                <a
                  href={
                    d.url
                      ? `${(import.meta.env.VITE_API_URL ?? 'http://localhost:4000/api/v1').replace('/api/v1', '')}${d.url}`
                      : d.fileRef
                  }
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-brand-700 hover:underline"
                >
                  View file
                </a>
              ) : null}
              <span className="ml-auto">
                <Badge tone={expiryTone(d.expiry)}>
                  {d.expiry ? new Date(d.expiry).toLocaleDateString() : 'No expiry'}
                </Badge>
              </span>
              {d.fileRef && <span className="w-full truncate text-xs text-ink-mute">{fileLabel(d.fileRef)}</span>}
            </li>
          ))}
          {vehicle.documents.length === 0 && <li className="text-sm text-ink-mute">No documents on file.</li>}
        </ul>
      </Card>
      {can('vehicles.manage') && (
        <Card>
          <CardTitle>Add document</CardTitle>
          <FileUpload
            label="Drop RC/insurance scan or click to browse (PDF/JPG/PNG/WebP, 10 MB)"
            onUploaded={(f) => setValue('fileRef', f.fileRef ?? f.url)}
          />
          <form
            className="mt-3 space-y-3"
            onSubmit={handleSubmit((v) =>
              mutateDocument.mutate(
                { id: vehicle._id, doc: { ...v, number: v.number || undefined, expiry: v.expiry || undefined, fileRef: v.fileRef || undefined } },
                { onSuccess: () => reset() },
              ),
            )}
          >
            <div>
              <label htmlFor="vd-type" className="field-label">Type</label>
              <Controller
                name="type"
                control={control}
                render={({ field }) => (
                  <Select
                    id="vd-type"
                    value={field.value ?? ''}
                    onChange={field.onChange}
                    options={TYPES.map((t) => ({ value: t, label: t }))}
                  />
                )}
              />
              {errors.type && <p role="alert" className="field-error">{errors.type.message}</p>}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="vd-num" className="field-label">Number</label>
                <Input id="vd-num" {...register('number')} />
              </div>
              <div>
                <label htmlFor="vd-exp" className="field-label">Expiry</label>
                <Controller
                  name="expiry"
                  control={control}
                  render={({ field }) => (
                    <DatePicker id="vd-exp" value={field.value ?? ''} onChange={field.onChange} />
                  )}
                />
              </div>
            </div>
            <div className="flex justify-end">
              <Button type="submit" loading={mutateDocument.isPending}>Save document</Button>
            </div>
          </form>
        </Card>
      )}
    </div>
  );
}
