import { useState } from 'react';
import { api } from '@/lib/api-client';
import { useCan } from '@/app/permissions';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Textarea } from '@/shared/components/ui/Textarea';
import { useToast } from '@/shared/components/feedback/Toast';

export function BookingManifest({ bookingId, booking, onUpdated }: { bookingId: string; booking: any; onUpdated: () => void }) {
  const can = useCan();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const initial = Array.isArray(booking.manifest)
    ? booking.manifest
        .map((p: any) => [p?.name, p?.phone].filter(Boolean).join(', '))
        .join('\n')
    : '';
  const [text, setText] = useState(initial);
  const [note, setNote] = useState('');
  const declared = Number(booking.trip?.passengers ?? booking.trip?.pax ?? 0);
  const parsed = text
    .split(/\r?\n/)
    .map((line: string) => line.trim())
    .filter(Boolean)
    .map((line: string) => {
      const [name, phone] = line.split(',').map((part: string) => part.trim());
      return { name: name || 'Passenger', phone: phone || undefined };
    });

  const save = async () => {
    if (declared > 0 && parsed.length !== declared) {
      toast(`Manifest has ${parsed.length} entries but ${declared} passengers are declared`, 'danger');
      return;
    }
    setBusy(true);
    try {
      await api(`/bookings/${bookingId}/manifest`, {
        method: 'PATCH',
        body: { manifest: parsed, note: note || undefined },
      });
      toast('Manifest version saved', 'ok');
      setNote('');
      onUpdated();
    } catch (err: any) {
      toast(err?.message || 'Could not save manifest', 'danger');
    } finally {
      setBusy(false);
    }
  };

  if (!Array.isArray(booking.manifest) && !declared) return null;

  return (
    <Card>
      <CardTitle>Passenger manifest {declared > 0 ? `(${parsed.length}/${declared})` : ''}</CardTitle>
      <p className="mt-1 text-xs text-ink-mute">
        One passenger per line as “Name, Phone”. Every edit creates a versioned audit entry.
      </p>
      <Textarea
        className="mt-3"
        rows={5}
        value={text}
        onChange={(e) => setText(e.target.value)}
        disabled={!can('bookings.edit')}
      />
      {can('bookings.edit') && (
        <div className="mt-3 space-y-2">
          <Textarea rows={2} placeholder="Change note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
          <Button size="sm" loading={busy} onClick={() => void save()}>
            Save manifest version
          </Button>
        </div>
      )}
      {Array.isArray(booking.manifestHistory) && booking.manifestHistory.length > 0 && (
        <p className="mt-2 text-[11px] text-ink-mute">{booking.manifestHistory.length} previous version(s) retained.</p>
      )}
    </Card>
  );
}
