/**
 * Pure customer scheduled-ride + multi-stop view helpers (P1.3).
 * Server owns scheduling/qualification; clients only format snapshots.
 */

export interface ScheduledStopLike {
  lat?: number;
  lng?: number;
  label?: string;
  addressLabel?: string;
}

export interface ScheduledStopEventLike {
  stopIndex?: number;
  index?: number;
  action?: string;
  type?: string;
  at?: string;
  occurredAt?: string;
}

export interface ScheduledStopRow {
  key: string;
  index: number;
  label: string;
  status: 'upcoming' | 'arrived' | 'departed';
  statusLabel: string;
}

export function formatScheduledAt(iso?: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleString('en-IN', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Kolkata',
  });
}

export function scheduledCountdownLabel(iso: string | undefined, now: Date = new Date()): string {
  if (!iso) return '';
  const target = new Date(iso).getTime();
  if (!Number.isFinite(target)) return '';
  const diffMin = Math.round((target - now.getTime()) / 60_000);
  if (diffMin <= 0) return 'Pickup time reached';
  if (diffMin < 60) return `in ${diffMin} min`;
  const hours = Math.floor(diffMin / 60);
  const mins = diffMin % 60;
  if (hours < 24) return mins > 0 ? `in ${hours}h ${mins}m` : `in ${hours}h`;
  const days = Math.floor(hours / 24);
  return `in ${days}d ${hours % 24}h`;
}

function eventIndex(event: ScheduledStopEventLike): number {
  const raw = event.stopIndex ?? event.index;
  const num = Number(raw);
  return Number.isInteger(num) && num >= 0 ? num : -1;
}

function eventAction(event: ScheduledStopEventLike): string {
  return String(event.action ?? event.type ?? '').trim().toLowerCase();
}

/**
 * Ordered stop rows for tracking. Status derives from server stopEvents
 * (arrive/depart), falling back to currentStopIndex (stops before it are
 * completed, the current stop is next/current).
 */
export function buildScheduledStopsView(input: {
  stops?: ScheduledStopLike[] | null;
  stopEvents?: ScheduledStopEventLike[] | null;
  currentStopIndex?: number;
}): ScheduledStopRow[] {
  const stops = Array.isArray(input.stops) ? input.stops : [];
  const events = Array.isArray(input.stopEvents) ? input.stopEvents : [];
  const currentIndex = Math.max(0, Math.trunc(Number(input.currentStopIndex) || 0));
  return stops.map((stop, index) => {
    const hasDepart = events.some(
      (event) => eventIndex(event) === index && eventAction(event).startsWith('depart'),
    );
    const hasArrive = events.some(
      (event) => eventIndex(event) === index && eventAction(event).startsWith('arrive'),
    );
    let status: ScheduledStopRow['status'] = 'upcoming';
    if (hasDepart || index < currentIndex) status = 'departed';
    else if (hasArrive || index === currentIndex) status = 'arrived';
    const label =
      String(stop.label ?? stop.addressLabel ?? '').trim() || `Stop ${index + 1}`;
    return {
      key: `stop-${index}`,
      index,
      label,
      status,
      statusLabel:
        status === 'departed' ? 'Completed' : status === 'arrived' ? 'Current stop' : 'Upcoming',
    };
  });
}
