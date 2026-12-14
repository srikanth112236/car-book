import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { portalApi } from '@/features/customer-portal/api/portal.api';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Badge } from '@/shared/components/ui/Badge';
import { Input } from '@/shared/components/ui/Input';
import { useToast } from '@/shared/components/feedback/Toast';
import { resolveMediaUrl } from '@/shared/lib/handover-db';
import { useRealtime } from '@/lib/socket';
import { fmtDate, inr } from '@/lib/format';

export function SavedDriversVehiclesCard() {
  const toast = useToast();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ['portal', 'saved-options'],
    queryFn: portalApi.savedOptions,
  });
  const [driverIds, setDriverIds] = useState<string[]>([]);
  const [vehicleIds, setVehicleIds] = useState<string[]>([]);

  useEffect(() => {
    if (!data) return;
    setDriverIds(data.savedDriverIds);
    setVehicleIds(data.preferredVehicleIds);
  }, [data]);

  const save = useMutation({
    mutationFn: () =>
      portalApi.savePreferences({
        savedDriverIds: driverIds,
        preferredVehicleIds: vehicleIds,
      }),
    onSuccess: async () => {
      toast('Saved drivers and preferred vehicles updated.', 'ok');
      await qc.invalidateQueries({ queryKey: ['portal', 'saved-options'] });
    },
    onError: (err: any) => toast(err?.message || 'Could not save preferences', 'danger'),
  });

  const toggle = (list: string[], id: string, setter: (next: string[]) => void) =>
    setter(list.includes(id) ? list.filter((row) => row !== id) : [...list, id]);

  if (isLoading) return <Card className="p-5 text-xs text-slate-500">Loading saved drivers…</Card>;

  return (
    <Card className="space-y-4 p-5">
      <div>
        <CardTitle>Saved drivers & preferred vehicles</CardTitle>
        <CardDescription>
          These are taken only from your own completed or scheduled trips. Preferences are stored on the server.
        </CardDescription>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-2">
          <h4 className="text-xs font-black uppercase tracking-wide text-slate-500">Drivers you have travelled with</h4>
          {(data?.drivers ?? []).length === 0 ? (
            <p className="text-xs text-slate-500">No previous driver is available yet.</p>
          ) : (
            <ul className="space-y-2">
              {data!.drivers.map((driver) => {
                const selected = driverIds.includes(driver.id);
                return (
                  <li key={driver.id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-3">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold text-slate-900">{driver.name}</p>
                      <p className="text-[10px] text-slate-500">
                        {driver.phoneMasked || 'Contact hidden'} · {driver.rating ? `★ ${driver.rating}` : 'No rating'}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant={selected ? 'secondary' : 'primary'}
                      onClick={() => toggle(driverIds, driver.id, setDriverIds)}
                    >
                      {selected ? 'Saved' : 'Save driver'}
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <div className="space-y-2">
          <h4 className="text-xs font-black uppercase tracking-wide text-slate-500">Preferred vehicles</h4>
          {(data?.vehicles ?? []).length === 0 ? (
            <p className="text-xs text-slate-500">No previous vehicle is available yet.</p>
          ) : (
            <ul className="space-y-2">
              {data!.vehicles.map((vehicle) => {
                const selected = vehicleIds.includes(vehicle.id);
                return (
                  <li key={vehicle.id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-3">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold text-slate-900">{vehicle.label}</p>
                      <p className="font-mono text-[10px] text-slate-500">{vehicle.registrationNumber}</p>
                    </div>
                    <Button
                      size="sm"
                      variant={selected ? 'secondary' : 'primary'}
                      onClick={() => toggle(vehicleIds, vehicle.id, setVehicleIds)}
                    >
                      {selected ? 'Preferred' : 'Prefer vehicle'}
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
      <div className="flex justify-end border-t border-slate-200 pt-3">
        <Button onClick={() => save.mutate()} loading={save.isPending}>Save saved-driver preferences</Button>
      </div>
    </Card>
  );
}

export function TripChatPanel({ bookingId }: { bookingId: string }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [draft, setDraft] = useState('');
  const { data, isLoading } = useQuery({
    queryKey: ['portal', 'booking-messages', bookingId],
    queryFn: () => portalApi.bookingMessages(bookingId),
    refetchInterval: 12_000,
    enabled: Boolean(bookingId),
  });
  useRealtime<{ bookingId?: string }>('booking.message', (event) => {
    if (String(event?.bookingId || '') === String(bookingId)) {
      void qc.invalidateQueries({ queryKey: ['portal', 'booking-messages', bookingId] });
    }
  }, Boolean(bookingId));

  const send = useMutation({
    mutationFn: () => portalApi.sendBookingMessage(bookingId, draft.trim()),
    onSuccess: async () => {
      setDraft('');
      await qc.invalidateQueries({ queryKey: ['portal', 'booking-messages', bookingId] });
    },
    onError: (err: any) => toast(err?.message || 'Could not send message', 'danger'),
  });

  return (
    <Card className="space-y-3 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <CardTitle>Trip chat</CardTitle>
          <CardDescription>
            Message your assigned driver without sharing full phone numbers.
          </CardDescription>
        </div>
        {data?.driver && (
          <Badge tone="neutral">
            {data.driver.name} · {data.driver.phoneMasked || 'Masked contact'}
          </Badge>
        )}
      </div>
      {isLoading ? (
        <p className="text-xs text-slate-500">Loading messages…</p>
      ) : (
        <div className="max-h-64 space-y-2 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 p-3">
          {(data?.messages ?? []).length === 0 && (
            <p className="text-center text-xs text-slate-500">No messages yet. Say hello or share a pickup note.</p>
          )}
          {(data?.messages ?? []).map((message) => {
            const mine = message.senderRole === 'customer';
            return (
              <div key={message.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[85%] rounded-xl px-3 py-2 text-xs ${mine ? 'bg-teal-700 text-white' : 'bg-white text-slate-800 border border-slate-200'}`}>
                  <p className="text-[9px] font-bold uppercase tracking-wide opacity-70">{message.senderName}</p>
                  <p className="mt-0.5 whitespace-pre-wrap">{message.message}</p>
                  <p className="mt-1 text-[9px] opacity-60">{new Date(message.createdAt).toLocaleString('en-IN')}</p>
                </div>
              </div>
            );
          })}
        </div>
      )}
      <div className="flex gap-2">
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Type a message for the driver…"
          maxLength={2000}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && draft.trim()) send.mutate();
          }}
        />
        <Button onClick={() => send.mutate()} disabled={!draft.trim()} loading={send.isPending}>
          Send
        </Button>
      </div>
    </Card>
  );
}

export function TripEvidenceTimeline({ booking }: { booking: any }) {
  const { data: inspections } = useQuery({
    queryKey: ['portal', 'inspections', booking?._id],
    queryFn: () => portalApi.inspections(String(booking._id)),
    enabled: Boolean(booking?._id),
  });
  const events = useMemo(() => {
    const rows: Array<{ title: string; at?: string; text?: string; media: string[] }> = [];
    if (booking?.pickupHandover) {
      const media = collectMedia(booking.pickupHandover);
      rows.push({
        title: 'Pickup handover',
        at: booking.pickupHandover.completedAt || booking.pickupHandover.scannedAt,
        text: booking.pickupHandover.notes || booking.pickupHandover.status,
        media,
      });
    }
    if (booking?.returnHandover) {
      rows.push({
        title: 'Return handover',
        at: booking.returnHandover.completedAt || booking.returnHandover.scannedAt,
        text: booking.returnHandover.notes || booking.returnHandover.status,
        media: collectMedia(booking.returnHandover),
      });
    }
    for (const row of inspections ?? []) {
      rows.push({
        title: `${row.type === 'return' ? 'Return' : row.type === 'pickup' ? 'Pickup' : 'KYC'} inspection`,
        at: row.createdAt,
        text: `${row.status}${row.odometer != null ? ` · ${row.odometer} km` : ''}${row.fuelLevel != null ? ` · ${row.fuelLevel}% fuel` : ''}`,
        media: collectMedia(row.media),
      });
    }
    return rows.sort((a, b) => new Date(b.at || 0).getTime() - new Date(a.at || 0).getTime());
  }, [booking, inspections]);

  return (
    <Card className="space-y-3 p-5">
      <div>
        <CardTitle>Trip photo & evidence timeline</CardTitle>
        <CardDescription>Read-only pickup/return evidence, inspection media and staff verification.</CardDescription>
      </div>
      {events.length === 0 ? (
        <p className="text-xs text-slate-500">No handover evidence has been recorded yet.</p>
      ) : (
        <ol className="space-y-3">
          {events.map((event, index) => (
            <li key={`${event.title}-${index}`} className="rounded-xl border border-slate-200 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-black text-slate-900">{event.title}</p>
                <span className="text-[10px] text-slate-500">{event.at ? fmtDate(event.at) : 'Time not recorded'}</span>
              </div>
              {event.text && <p className="mt-1 text-[11px] text-slate-500">{event.text}</p>}
              {event.media.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {event.media.slice(0, 8).map((url, mediaIndex) => (
                    <a key={`${url}-${mediaIndex}`} href={resolveMediaUrl(url)} target="_blank" rel="noreferrer" className="block h-16 w-20 overflow-hidden rounded-lg border border-slate-200">
                      <img src={resolveMediaUrl(url)} alt={`${event.title} evidence`} className="h-full w-full object-cover" loading="lazy" />
                    </a>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

function collectMedia(source: any): string[] {
  if (!source || typeof source !== 'object') return [];
  const found: string[] = [];
  for (const value of Object.values(source)) {
    if (typeof value === 'string' && (value.startsWith('http') || value.startsWith('/uploads') || value.startsWith('/api/v1/') || value.startsWith('data:image'))) {
      found.push(value);
    } else if (Array.isArray(value)) {
      for (const row of value) {
        if (typeof row === 'string' && (row.startsWith('http') || row.startsWith('/uploads') || row.startsWith('/api/v1/') || row.startsWith('data:image'))) {
          found.push(row);
        }
      }
    } else if (value && typeof value === 'object') {
      found.push(...collectMedia(value));
    }
  }
  return [...new Set(found)];
}

export function CustomerAnalyticsPanel() {
  const { data } = useQuery({ queryKey: ['portal', 'analytics'], queryFn: portalApi.analytics, refetchInterval: 60_000 });
  if (!data) return null;
  const maxMonth = Math.max(1, ...data.monthlySpend.map((row) => row.amount));
  return (
    <Card className="space-y-4 p-5">
      <div>
        <CardTitle>Your travel analytics</CardTitle>
        <CardDescription>Personal trip, spend and loyalty funnel from server records.</CardDescription>
      </div>
      <div className="grid grid-cols-2 gap-3 text-center sm:grid-cols-4">
        <Metric label="Trips" value={data.totalTrips} />
        <Metric label="Completed" value={data.completedTrips} />
        <Metric label="Spent" value={inr(data.totalSpend)} />
        <Metric label="Rating" value={data.averageRating == null ? '—' : `${data.averageRating}/5`} />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <p className="text-[10px] font-black uppercase tracking-wide text-slate-500">Monthly spend</p>
          <div className="mt-2 space-y-2">
            {data.monthlySpend.length === 0 && <p className="text-xs text-slate-500">No paid invoices yet.</p>}
            {data.monthlySpend.map((row) => (
              <div key={row.month} className="flex items-center gap-2 text-[10px]">
                <span className="w-16 text-slate-500">{row.month}</span>
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                  <div className="h-full rounded-full bg-teal-600" style={{ width: `${Math.max(4, (row.amount / maxMonth) * 100)}%` }} />
                </div>
                <span className="w-20 text-right font-bold text-slate-700">{inr(row.amount)}</span>
              </div>
            ))}
          </div>
        </div>
        <div>
          <p className="text-[10px] font-black uppercase tracking-wide text-slate-500">Personal funnel</p>
          <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
            <Funnel label="Bookings" value={data.funnel.bookings} />
            <Funnel label="Completed" value={data.funnel.completed} />
            <Funnel label="Reviewed" value={data.funnel.reviewed} />
            <Funnel label="Rebooked" value={data.funnel.rebooked ? 'Yes' : 'No'} />
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {data.serviceMix.map((row) => (
              <span key={row.type} className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                {row.type}: {row.count}
              </span>
            ))}
          </div>
        </div>
      </div>
    </Card>
  );
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
      <span className="block text-[9px] font-black uppercase tracking-wide text-slate-500">{label}</span>
      <span className="mt-1 block text-lg font-black text-slate-900">{value}</span>
    </div>
  );
}

function Funnel({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-lg border border-slate-200 px-2 py-1.5">
      <span className="block text-[9px] text-slate-500">{label}</span>
      <span className="font-black text-slate-900">{value}</span>
    </div>
  );
}
