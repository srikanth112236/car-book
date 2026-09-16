import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { bookingsApi } from '@/features/bookings/api/bookings.api';
import { toIsoForServer } from '@/features/bookings/hooks/useVehicleAvailability';

const toLocalInput = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

/** Rejects after ms so slow probes never hang the verdict UI. */
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
}

interface AltVehicle {
  _id: string;
  registrationNumber: string;
  model?: string;
  categoryId?: string;
}

/**
 * Enterprise slot check: free/conflict verdict + WHY (which booking, link) +
 * nearest free time for the same combo + other free vehicles then — each with
 * a one-click Book action. Same server check the booking flow uses.
 */
export function SlotAlternatives({
  vehicleId,
  driverId,
  scheduledAt,
  hours,
  vehicles,
  onUseTime,
  showAlternatives = true,
}: {
  vehicleId?: string;
  driverId?: string;
  scheduledAt: string;
  hours: number;
  vehicles: AltVehicle[];
  onUseTime: (local: string) => void;
  showAlternatives?: boolean;
}) {
  const navigate = useNavigate();
  const [result, setResult] = useState<any>(null);
  const [checking, setChecking] = useState(false);
  const [nextFree, setNextFree] = useState<string | null>(null);
  const [altFree, setAltFree] = useState<AltVehicle[]>([]);
  const [probing, setProbing] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [nonce, setNonce] = useState(0);
  const runId = useRef(0);

  const atIso = toIsoForServer(scheduledAt);
  const ready = Boolean((vehicleId || driverId) && atIso);
  const selectedVehicle = vehicles.find((v) => v._id === vehicleId);

  useEffect(() => {
    const id = ++runId.current;
    setResult(null);
    setNextFree(null);
    setAltFree([]);
    setTimedOut(false);
    if (!ready || !atIso) return;
    let cancelled = false;
    (async () => {
      setChecking(true);
      setProbing(true);
      try {
        const r = await withTimeout(
          bookingsApi.checkAvailability({
            vehicleId: vehicleId || undefined,
            driverId: driverId || undefined,
            scheduledAt: atIso,
            estimatedHours: hours,
          }),
          10_000,
        );
        if (cancelled || runId.current !== id) return;
        setResult(r);
        if (!r.available) {
          // Nearest free time for the SAME combo: probe +1h … +8h.
          const base = new Date(atIso).getTime();
          for (let i = 1; i <= 8; i++) {
            const t = new Date(base + i * 3600 * 1000).toISOString();
            let pr: any = null;
            try {
              pr = await withTimeout(
                bookingsApi.checkAvailability({
                  vehicleId: vehicleId || undefined,
                  driverId: driverId || undefined,
                  scheduledAt: t,
                  estimatedHours: hours,
                }),
                7_000,
              );
            } catch {
              continue; // slow probe — try the next hour
            }
            if (cancelled || runId.current !== id) return;
            if (pr.available) {
              setNextFree(toLocalInput(new Date(t)));
              break;
            }
          }
          // Other free vehicles at the SAME time (same category first).
          // Skipped when the parent already lists them (merged search view).
          if (showAlternatives) {
            const sameCat = selectedVehicle?.categoryId
              ? vehicles.filter(
                  (v) =>
                    v._id !== vehicleId &&
                    (v.categoryId || '').toLowerCase().replace(/[^a-z0-9]/g, '') ===
                      (selectedVehicle.categoryId || '').toLowerCase().replace(/[^a-z0-9]/g, ''),
                )
              : [];
            const pool = [...sameCat, ...vehicles.filter((v) => v._id !== vehicleId && !sameCat.includes(v))].slice(0, 6);
            const settled = await Promise.all(
              pool.map(async (v) => {
                try {
                  const cr = await withTimeout(
                    bookingsApi.checkAvailability({
                      vehicleId: v._id,
                      scheduledAt: atIso,
                      estimatedHours: hours,
                    }),
                    7_000,
                  );
                  return cr.available ? v : null;
                } catch {
                  return null;
                }
              }),
            );
            if (cancelled || runId.current !== id) return;
            setAltFree(settled.filter(Boolean).slice(0, 3) as AltVehicle[]);
          }
        }
      } catch {
        if (!cancelled && runId.current === id) {
          setTimedOut(true);
          setResult(null);
        }
      } finally {
        if (!cancelled && runId.current === id) {
          setChecking(false);
          setProbing(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vehicleId, driverId, atIso, hours, nonce]);

  const book = (vId?: string, dId?: string) => {
    const p = new URLSearchParams();
    if (vId || vehicleId) p.set('fv', (vId || vehicleId) as string);
    if (dId || driverId) p.set('fd', (dId || driverId) as string);
    if (atIso) p.set('fat', atIso);
    const cat = (vehicles.find((v) => v._id === (vId || vehicleId)) as any)?.categoryId;
    if (cat) p.set('fcat', cat);
    p.set('fhrs', String(hours));
    navigate(`/admin/bookings/new?${p.toString()}`);
  };

  if (!ready) {
    return <p className="text-xs text-ink-mute">Pick a vehicle or driver and a time — the server verdict appears here automatically.</p>;
  }

  if (timedOut && !result) {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-warning/50 bg-warning/10 p-3">
        <span className="text-sm font-medium text-ink">Server took too long — no verdict yet.</span>
        <Button size="sm" variant="secondary" onClick={() => setNonce((n) => n + 1)}>
          Retry check
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-lg border border-line bg-[#f7f9f8] p-3" aria-live="polite">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-ink">Slot verdict</span>
        {checking && !result ? (
          <Badge tone="neutral">Checking…</Badge>
        ) : result ? (
          <Badge tone={result.available ? 'ok' : 'danger'}>
            {result.available ? 'Free — bookable' : 'Conflict'}
          </Badge>
        ) : null}
        {result?.window && (
          <span className="ml-auto text-xs text-ink-mute">
            {new Date(result.window.start).toLocaleString()} → {new Date(result.window.end).toLocaleString()}
          </span>
        )}
      </div>

      {result?.available && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-ink-soft">This exact combo is free.</span>
          <Button size="sm" onClick={() => book()}>
            Book this slot →
          </Button>
        </div>
      )}

      {result && !result.available && (
        <div className="space-y-2">
          <p className="text-xs font-bold uppercase tracking-wide text-danger">Why not</p>
          <ul className="space-y-1">
            {(result.conflicts ?? []).map((c: any, i: number) => (
              <li key={i} className="text-sm text-ink">
                <span className="font-semibold capitalize">{c.resource}</span>
                {' — '}
                <span className="text-ink-soft">{c.message}</span>
                {c.bookingId && (
                  <Link to={`/admin/bookings/${c.bookingId}`} className="ml-1.5 text-xs font-semibold text-brand-700 hover:underline">
                    Open {c.bookingNumber || 'booking'} →
                  </Link>
                )}
              </li>
            ))}
            {(result.conflicts ?? []).length === 0 && (
              <li className="text-sm text-ink-soft">Blocked (e.g. maintenance / inactive) — see message above.</li>
            )}
          </ul>

          {probing && !nextFree && <p className="text-xs text-ink-mute">Looking for the nearest free time…</p>}
          {nextFree && (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-ok/40 bg-ok/5 p-2">
              <span className="text-sm font-semibold text-ink">
                Same combo free from {new Date(nextFree).toLocaleString()}
              </span>
              <Button size="sm" variant="secondary" onClick={() => onUseTime(nextFree)}>
                Use this time
              </Button>
              <Button size="sm" onClick={() => book()}>
                Book then →
              </Button>
            </div>
          )}

          {showAlternatives && altFree.length > 0 && (
            <div>
              <p className="text-xs font-bold uppercase tracking-wide text-ink-soft">Also free at requested time</p>
              <ul className="mt-1 grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                {altFree.map((v) => (
                  <li key={v._id} className="flex items-center justify-between gap-1 rounded-md border border-line bg-surface p-2">
                    <span className="truncate font-mono text-xs font-bold text-ink" title={`${v.registrationNumber} ${v.model || ''}`}>
                      {v.registrationNumber}
                    </span>
                    <button
                      type="button"
                      onClick={() => book(v._id)}
                      className="shrink-0 text-xs font-semibold text-brand-700 hover:underline"
                    >
                      Book →
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
