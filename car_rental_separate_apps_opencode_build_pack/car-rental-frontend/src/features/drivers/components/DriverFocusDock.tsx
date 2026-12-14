import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Modal } from '@/shared/components/ui/Modal';
import { Select } from '@/shared/components/ui/Select';
import { Textarea } from '@/shared/components/ui/Textarea';
import { useToast } from '@/shared/components/feedback/Toast';
import { inr } from '@/lib/format';
import { useAuthStore } from '@/app/store';
import { isNetworkFailure, queueDriverAction } from '@/shared/lib/driver-trip-offline';

interface Earnings {
  today: { allowances: number; trips: number; tripPay?: number };
  week: { allowances: number; trips: number; tripPay?: number };
  month: { allowances: number; trips: number; tripPay?: number; netPay?: number };
  baseSalary?: number;
  hourlyRate?: number;
  rating: number;
  payoutStatus: string;
  current?: { netPay: number; status: string };
}

function useCountdown(iso?: string) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return useMemo(() => {
    if (!iso) return null;
    const delta = new Date(iso).getTime() - now;
    if (!Number.isFinite(delta)) return null;
    const minutes = Math.round(delta / 60_000);
    if (minutes >= 0 && minutes < 60) return `in ${minutes}m`;
    const hours = Math.floor(Math.abs(minutes) / 60);
    const mins = Math.abs(minutes) % 60;
    return minutes >= 0 ? `in ${hours}h ${mins}m` : `${hours}h ${mins}m ago`;
  }, [iso, now]);
}

export function DriverFocusDock({
  trip,
}: {
  trip?: {
    id?: string;
    bookingNumber?: string;
    status?: string;
    scheduledAt?: string;
    customerName?: string;
    customerPhone?: string;
    pickupAddress?: string;
    dropoffAddress?: string;
  } | null;
}) {
  const toast = useToast();
  const user = useAuthStore((state) => state.user);
  const [sosOpen, setSosOpen] = useState(false);
  const [sosType, setSosType] = useState('breakdown');
  const [sosNotes, setSosNotes] = useState('');
  const [location, setLocation] = useState('');
  const countdown = useCountdown(trip?.scheduledAt);

  const { data: earnings } = useQuery({
    queryKey: ['driver', 'earnings'],
    queryFn: () => api<Earnings>('/drivers/me/earnings'),
    refetchInterval: 60_000,
  });

  const { data: contact } = useQuery({
    queryKey: ['driver', 'contact', trip?.id],
    queryFn: () =>
      api<{
        mode: 'relay' | 'direct';
        phone: string;
        whatsapp: string;
        note: string;
      }>(`/drivers/me/contact/${encodeURIComponent(String(trip?.id))}`).catch(() => null),
    enabled: Boolean(trip?.id),
    refetchInterval: 60_000,
  });
  const contactPhone = contact?.phone || trip?.customerPhone || '';
  const contactNote = contact?.mode === 'relay' ? contact.note : '';

  const sos = useMutation({
    mutationFn: () =>
      api<{ ticketNumber: string; message: string }>('/drivers/me/sos', {
        method: 'POST',
        body: { type: sosType, notes: sosNotes, location },
      }),
    onSuccess: (result) => {
      toast(`SOS sent · ${result.ticketNumber}. ${result.message}`, 'ok');
      setSosOpen(false);
      setSosNotes('');
    },
    onError: (err: any) => {
      if (isNetworkFailure(err) && user?.companyId && user?._id) {
        queueDriverAction(String(user.companyId), String(user._id), {
          kind: 'sos',
          payload: { type: sosType, notes: sosNotes, location },
        });
        setSosOpen(false);
        setSosNotes('');
        toast('SOS saved offline. It will send automatically when the connection returns.', 'info');
        return;
      }
      toast(err?.message || 'SOS could not be sent', 'danger');
    },
  });

  const captureLocation = () => {
    if (!navigator.geolocation) {
      setLocation('Location unavailable');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => setLocation(`${pos.coords.latitude.toFixed(5)}, ${pos.coords.longitude.toFixed(5)}`),
      () => setLocation('Location permission denied'),
      { timeout: 8000 },
    );
  };

  const pickupMaps = trip?.pickupAddress || trip?.customerName
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(trip.pickupAddress || trip.customerName || '')}`
    : null;
  const dropMaps = trip?.dropoffAddress
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(trip.dropoffAddress)}`
    : null;

  return (
    <>
      <div className="rounded-2xl border border-slate-800 bg-gradient-to-r from-slate-950 via-slate-900 to-slate-950 p-4 text-white shadow-lg">
        <div className="grid gap-4 md:grid-cols-[1.4fr_1fr_1fr_auto] md:items-center">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-black uppercase tracking-widest text-emerald-300">Driver focus</span>
              {trip?.status && <Badge tone="info">{trip.status}</Badge>}
              {countdown && <span className="text-xs font-bold text-amber-300">{countdown}</span>}
            </div>
            <p className="mt-1 truncate text-sm font-bold">
              {trip?.bookingNumber ? `Trip ${trip.bookingNumber}` : 'No active trip — you are available'}
            </p>
            <p className="truncate text-xs text-slate-400">
              {trip?.customerName ? trip.customerName : 'Offers appear here the moment dispatch assigns you.'}
            </p>
            {contactNote && <p className="mt-1 text-[10px] text-amber-300">{contactNote}</p>}
          </div>

          <div className="flex items-center gap-2">
            {pickupMaps && (
              <a href={pickupMaps} target="_blank" rel="noreferrer" className="flex-1">
                <Button size="sm" variant="secondary" className="w-full">Pickup</Button>
              </a>
            )}
            {dropMaps && (
              <a href={dropMaps} target="_blank" rel="noreferrer" className="flex-1">
                <Button size="sm" variant="secondary" className="w-full">Drop</Button>
              </a>
            )}
            {contactPhone && (
              <a href={`tel:${contactPhone}`} className="flex-1">
                <Button size="sm" variant="secondary" className="w-full">Call</Button>
              </a>
            )}
            {contactPhone && (
              <a
                href={`https://wa.me/${contactPhone.replace(/\D/g, '')}`}
                target="_blank"
                rel="noreferrer"
                className="flex-1"
              >
                <Button size="sm" variant="secondary" className="w-full">WhatsApp</Button>
              </a>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2 text-center">
            <div className="rounded-xl bg-white/5 p-2">
              <p className="text-[9px] uppercase tracking-wide text-slate-400">Today</p>
              <p className="text-sm font-black">{earnings ? inr(earnings.today.allowances) : '—'}</p>
              <p className="text-[9px] text-slate-500">{earnings?.today.trips ?? 0} trips</p>
            </div>
            <div className="rounded-xl bg-white/5 p-2">
              <p className="text-[9px] uppercase tracking-wide text-slate-400">Month</p>
              <p className="text-sm font-black">{earnings ? inr(earnings.month.allowances) : '—'}</p>
              <p className="text-[9px] text-slate-500">{earnings?.month.trips ?? 0} trips</p>
            </div>
          </div>

          <Button
            onClick={() => setSosOpen(true)}
            className="bg-red-600 text-white hover:bg-red-700"
          >
            SOS
          </Button>
        </div>
      </div>

      <Modal open={sosOpen} onClose={() => setSosOpen(false)} title="Emergency SOS">
        <div className="space-y-3">
          <p className="rounded-xl border border-danger/30 bg-danger/5 p-3 text-xs font-semibold text-danger">
            This creates a critical incident, pages operations and is audited. Use only for a real emergency.
          </p>
          <div className="space-y-1">
            <label className="field-label">Type</label>
            <Select
              value={sosType}
              onChange={setSosType}
              options={[
                { value: 'breakdown', label: 'Breakdown' },
                { value: 'accident', label: 'Accident' },
                { value: 'tyre', label: 'Tyre' },
                { value: 'electrical', label: 'Electrical' },
                { value: 'other', label: 'Other' },
              ]}
            />
          </div>
          <div className="space-y-1">
            <label className="field-label">Location</label>
            <div className="flex gap-2">
              <input
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Landmark or coordinates"
                className="h-11 w-full rounded-md border border-line bg-surface px-3 text-sm text-ink"
              />
              <Button variant="secondary" type="button" onClick={captureLocation}>
                Use GPS
              </Button>
            </div>
          </div>
          <div className="space-y-1">
            <label className="field-label">What happened?</label>
            <Textarea
              value={sosNotes}
              onChange={(e) => setSosNotes(e.target.value)}
              rows={3}
              placeholder="Short description for the ops team"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setSosOpen(false)}>Cancel</Button>
            <Button
              className="bg-red-600 text-white hover:bg-red-700"
              onClick={() => sos.mutate()}
              disabled={sos.isPending}
            >
              {sos.isPending ? 'Sending…' : 'Send SOS'}
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
