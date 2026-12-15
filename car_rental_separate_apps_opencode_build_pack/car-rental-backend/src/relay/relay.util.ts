import * as crypto from 'crypto';
import { BadRequestException } from '@nestjs/common';

export type RelayHubLike = {
  _id?: any;
  name?: string;
  code?: string;
  city?: string;
  state?: string;
  address?: string;
  branchId?: string;
  bufferMinutes?: number;
  active?: boolean;
};

export type RelayLegInput = {
  fromHubId?: string;
  toHubId?: string;
  pickupAddress?: string;
  dropoffAddress?: string;
  scheduledAt: string | Date;
  estimatedHours?: number;
  estimatedKm?: number;
  notes?: string;
};

export interface NormalizedRelayLeg {
  sequence: number;
  legNumber: number;
  fromHubId?: string;
  fromHub?: Record<string, any>;
  toHubId?: string;
  toHub?: Record<string, any>;
  pickupAddress: string;
  dropoffAddress: string;
  scheduledAt: Date;
  estimatedHours: number;
  estimatedKm: number;
  notes?: string;
}

export interface NormalizedRelayPlan {
  legs: NormalizedRelayLeg[];
  totalKm: number;
  totalHours: number;
  firstStart: Date;
  lastEnd: Date;
  hubIds: string[];
  transferBufferMinutes: number;
}

export interface LegTrackingPayload {
  legId: string;
  bookingId: string;
  companyId: string;
  exp: number;
  scope: 'leg-tracking';
}

const normAddress = (value: any) => String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();

function snapshotHub(hub: RelayHubLike): Record<string, any> {
  return {
    id: String(hub._id),
    name: hub.name,
    code: hub.code,
    city: hub.city,
    state: hub.state,
    address: hub.address,
    bufferMinutes: Number(hub.bufferMinutes ?? 30),
  };
}

/**
 * Validate and normalize the ordered leg plan for a chauffeured relay.
 * - each leg must resolve a pickup and dropoff address (hub snapshot wins)
 * - consecutive legs must meet at the same configured hub or same address
 * - next departure must respect the handoff hub's buffer after the prior leg
 */
export function normalizeRelayLegs(
  rawLegs: RelayLegInput[],
  hubsById: Map<string, RelayHubLike>,
  options: { defaultBufferMinutes?: number } = {},
): NormalizedRelayPlan {
  if (!Array.isArray(rawLegs) || rawLegs.length < 2 || rawLegs.length > 8) {
    throw new BadRequestException('A relay journey needs between 2 and 8 legs');
  }
  const legs: NormalizedRelayLeg[] = [];
  let previousEnd: Date | null = null;
  let previousDropoff = '';
  let previousToHubId: string | undefined;
  let totalKm = 0;
  let totalHours = 0;
  const hubIds = new Set<string>();

  for (let index = 0; index < rawLegs.length; index += 1) {
    const raw = rawLegs[index] || ({} as RelayLegInput);
    const fromHub = raw.fromHubId ? hubsById.get(String(raw.fromHubId)) : undefined;
    const toHub = raw.toHubId ? hubsById.get(String(raw.toHubId)) : undefined;
    if (raw.fromHubId && !fromHub) throw new BadRequestException(`Relay hub not found for leg ${index + 1}`);
    if (raw.toHubId && !toHub) throw new BadRequestException(`Relay hub not found for leg ${index + 1}`);
    if (fromHub?._id) hubIds.add(String(fromHub._id));
    if (toHub?._id) hubIds.add(String(toHub._id));

    const pickupAddress = String(fromHub?.address || raw.pickupAddress || '').trim();
    const dropoffAddress = String(toHub?.address || raw.dropoffAddress || '').trim();
    if (!pickupAddress) throw new BadRequestException(`Leg ${index + 1} requires a pickup address or from hub`);
    if (!dropoffAddress) throw new BadRequestException(`Leg ${index + 1} requires a dropoff address or to hub`);

    const scheduledAt = raw.scheduledAt ? new Date(raw.scheduledAt) : new Date(NaN);
    if (Number.isNaN(scheduledAt.getTime())) {
      throw new BadRequestException(`Leg ${index + 1} has an invalid scheduledAt`);
    }
    const estimatedHours = Number(raw.estimatedHours ?? 4);
    const estimatedKm = Number(raw.estimatedKm ?? 0);
    if (!Number.isFinite(estimatedHours) || estimatedHours <= 0 || estimatedHours > 72) {
      throw new BadRequestException(`Leg ${index + 1} estimatedHours must be between 0 and 72`);
    }
    if (!Number.isFinite(estimatedKm) || estimatedKm < 0) {
      throw new BadRequestException(`Leg ${index + 1} estimatedKm cannot be negative`);
    }

    if (index > 0) {
      if (previousToHubId || raw.fromHubId) {
        if (!previousToHubId || !raw.fromHubId || String(previousToHubId) !== String(raw.fromHubId)) {
          throw new BadRequestException(
            `Leg ${index + 1} must start at the handoff hub where leg ${index} ends`,
          );
        }
      } else if (normAddress(previousDropoff) !== normAddress(pickupAddress)) {
        throw new BadRequestException(
          `Leg ${index + 1} pickup must match leg ${index} dropoff or share a relay hub`,
        );
      }
      const sharedHub = toHub || fromHub;
      const buffer = Math.max(
        0,
        Number(sharedHub?.bufferMinutes ?? options.defaultBufferMinutes ?? 0),
      );
      const earliest = new Date(previousEnd!.getTime() + buffer * 60_000);
      if (scheduledAt.getTime() < earliest.getTime()) {
        throw new BadRequestException(
          `Leg ${index + 1} cannot start before the handoff buffer ends (${earliest.toISOString()})`,
        );
      }
    }

    const legEnd = new Date(scheduledAt.getTime() + estimatedHours * 3_600_000);
    legs.push({
      sequence: index + 1,
      legNumber: index + 1,
      fromHubId: raw.fromHubId ? String(raw.fromHubId) : undefined,
      fromHub: fromHub ? snapshotHub(fromHub) : undefined,
      toHubId: raw.toHubId ? String(raw.toHubId) : undefined,
      toHub: toHub ? snapshotHub(toHub) : undefined,
      pickupAddress,
      dropoffAddress,
      scheduledAt,
      estimatedHours,
      estimatedKm,
      notes: raw.notes ? String(raw.notes).slice(0, 500) : undefined,
    });
    totalKm += estimatedKm;
    totalHours += estimatedHours;
    previousEnd = legEnd;
    previousDropoff = dropoffAddress;
    previousToHubId = raw.toHubId ? String(raw.toHubId) : undefined;
  }

  return {
    legs,
    totalKm: Math.round(totalKm * 100) / 100,
    totalHours: Math.round(totalHours * 100) / 100,
    firstStart: legs[0].scheduledAt,
    lastEnd: previousEnd!,
    hubIds: [...hubIds],
    transferBufferMinutes: Math.max(0, Number(options.defaultBufferMinutes ?? 30)),
  };
}

/** Allocate the parent invoice total across legs; the last leg absorbs rounding. */
export function allocateFareShares(total: number, legs: Array<{ estimatedKm?: number; estimatedHours?: number }>): number[] {
  const amount = Math.max(0, Number(total) || 0);
  if (!legs.length) return [];
  const weights = legs.map((leg) => {
    const km = Math.max(0, Number(leg.estimatedKm) || 0);
    const hours = Math.max(0, Number(leg.estimatedHours) || 0);
    return km > 0 ? km : hours > 0 ? hours : 1;
  });
  const sum = weights.reduce((acc, value) => acc + value, 0) || 1;
  const shares: number[] = [];
  let allocated = 0;
  for (let i = 0; i < legs.length; i += 1) {
    if (i === legs.length - 1) {
      shares.push(Math.round((amount - allocated) * 100) / 100);
    } else {
      const share = Math.round((amount * (weights[i] / sum)) * 100) / 100;
      allocated = Math.round((allocated + share) * 100) / 100;
      shares.push(share);
    }
  }
  return shares;
}

export function signLegTrackingToken(payload: LegTrackingPayload, secret: string): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifyLegTrackingToken(token: string | undefined, secret: string): LegTrackingPayload | null {
  if (!token) return null;
  const [body, sig] = String(token).split('.');
  if (!body || !sig) return null;
  const expected = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  if (expected.length !== sig.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig))) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload?.legId || !payload?.bookingId || !payload?.companyId) return null;
    if (payload.scope !== 'leg-tracking') return null;
    if (Number(payload.exp) < Date.now()) return null;
    return payload as LegTrackingPayload;
  } catch {
    return null;
  }
}
