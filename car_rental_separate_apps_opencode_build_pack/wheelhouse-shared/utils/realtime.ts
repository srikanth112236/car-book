/**
 * Realtime sequence helpers for Socket.IO `/rides`.
 *
 * Ephemeral GPS ticks (`driver:location`, `ride.driver_location`, `ride.location_updated`)
 * are fire-and-forget and MUST NEVER affect `lastAppliedSeq` or trigger gap refetches.
 */

const EPHEMERAL_LOCATION_EVENTS = new Set<string>([
  'driver:location',
  'ride.driver_location',
  'ride.location_updated',
]);

export function isEphemeralLocationEvent(eventType: string): boolean {
  return EPHEMERAL_LOCATION_EVENTS.has(String(eventType || '').trim());
}

export interface SeqDecision {
  ignore: boolean;
  gap: boolean;
  nextSeq: number;
}

export function evaluateLifecycleSeq(
  incomingSeq: number | undefined,
  lastAppliedSeq: number,
  eventType: string,
): SeqDecision {
  if (isEphemeralLocationEvent(eventType)) {
    return { ignore: false, gap: false, nextSeq: lastAppliedSeq };
  }
  if (typeof incomingSeq !== 'number' || !Number.isFinite(incomingSeq)) {
    return { ignore: false, gap: false, nextSeq: lastAppliedSeq };
  }
  if (incomingSeq <= lastAppliedSeq) {
    return { ignore: true, gap: false, nextSeq: lastAppliedSeq };
  }
  const gap = lastAppliedSeq > 0 && incomingSeq > lastAppliedSeq + 1;
  return { ignore: false, gap, nextSeq: incomingSeq };
}
