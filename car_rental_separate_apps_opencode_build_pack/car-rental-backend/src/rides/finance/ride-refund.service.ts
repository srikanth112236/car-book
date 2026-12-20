import { BadRequestException, Injectable } from '@nestjs/common';
import { MobilityLedgerService } from './mobility-ledger.service';
import { allocateRefundReversalAmountPaise } from './ride-refund.rules';

/**
 * Local Rides refund/reversal ledger flow (Phase 3.5).
 *
 * Corrections are always appended to `mobility_ledger_entries`; original
 * entries and immutable `ride_financials` are never edited. Full refunds
 * mirror every original ride entry via `reverseEntry`; partial refunds post
 * deterministic pro-rata reversal entries bound to each original entry.
 * Replays return the existing reversal entries without double mutation.
 */

export interface ReverseRideLedgerEntriesInput {
  companyId: string;
  rideId: string;
  riderId?: string;
  refundPaise?: number;
  totalChargePaise?: number;
  reason: string;
  actorId?: string;
  now?: Date;
  session?: any;
}

export interface ReverseRideLedgerEntriesResult {
  reversalEntryIds: string[];
  reversedOriginalEntryIds: string[];
  reversalEntries: any[];
  partial: boolean;
  skippedOriginalEntryIds: string[];
}

function clean(value: unknown, label: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new BadRequestException(`${label} is required`);
  return text;
}

@Injectable()
export class RideRefundService {
  constructor(private readonly ledger: MobilityLedgerService) {}

  async reverseRideLedgerEntries(
    input: ReverseRideLedgerEntriesInput,
  ): Promise<ReverseRideLedgerEntriesResult> {
    if (!input || typeof input !== 'object') {
      throw new BadRequestException('refund reversal input is required');
    }
    const companyId = clean(input.companyId, 'companyId');
    const rideId = clean(input.rideId, 'rideId');
    const reason = clean(input.reason, 'reason');
    const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
    const entries = await this.ledger.listRideEntries(companyId, rideId);
    const reversalByOriginal = new Map<string, any>();
    for (const entry of entries) {
      if (entry?.type === 'reversal' && entry?.reversalOfEntryId) {
        reversalByOriginal.set(String(entry.reversalOfEntryId), entry);
      }
    }
    const originals = entries.filter(
      (entry) => entry?.type !== 'reversal' && !entry?.reversalOfEntryId,
    );
    const refundPaise = Number(input.refundPaise);
    const totalChargePaise = Number(input.totalChargePaise);
    const partial =
      Number.isFinite(refundPaise) &&
      refundPaise > 0 &&
      Number.isFinite(totalChargePaise) &&
      totalChargePaise > 0 &&
      refundPaise < totalChargePaise;

    const reversalEntryIds: string[] = [];
    const reversedOriginalEntryIds: string[] = [];
    const reversalEntries: any[] = [];
    const skippedOriginalEntryIds: string[] = [];

    for (const original of originals) {
      const originalId = String(original.entryId ?? '');
      if (!originalId) continue;
      const existing = reversalByOriginal.get(originalId);
      if (existing) {
        reversedOriginalEntryIds.push(originalId);
        reversalEntryIds.push(String(existing.entryId));
        reversalEntries.push(existing);
        continue;
      }
      if (!partial) {
        const reversed = await this.ledger.reverseEntry({
          companyId,
          entryId: originalId,
          ...(original.riderId ? { riderId: String(original.riderId) } : {}),
          reason,
          ...(input.actorId ? { actorId: input.actorId } : {}),
          occurredAt: now,
          now,
          ...(input.session ? { session: input.session } : {}),
        });
        reversedOriginalEntryIds.push(originalId);
        reversalEntryIds.push(String(reversed.entry.entryId));
        reversalEntries.push(reversed.entry);
        continue;
      }
      const allocated = allocateRefundReversalAmountPaise({
        originalAmountPaise: Number(original.amountPaise) || 0,
        refundPaise,
        totalChargePaise,
      });
      if (allocated <= 0) {
        skippedOriginalEntryIds.push(originalId);
        continue;
      }
      const originalAmount = Number(original.amountPaise) || 0;
      const reversalAmount = originalAmount > 0 ? -allocated : allocated;
      const posted = await this.ledger.postEntry({
        companyId,
        riderId: String(original.riderId),
        type: 'reversal',
        amountPaise: reversalAmount,
        referenceType: 'reversal',
        referenceId: originalId,
        ...(original.rideId ? { rideId: String(original.rideId) } : { rideId }),
        description: `Partial refund reversal: ${reason}`,
        occurredAt: now,
        ...(input.actorId ? { createdBy: input.actorId } : {}),
        reversalOfEntryId: originalId,
        metadata: {
          originalType: original.type,
          originalAmountPaise: originalAmount,
          partial: true,
          refundPaise,
          totalChargePaise,
          reason,
        },
        now,
        ...(input.session ? { session: input.session } : {}),
      });
      if (posted.replayed && !posted.entry) {
        skippedOriginalEntryIds.push(originalId);
        continue;
      }
      reversedOriginalEntryIds.push(originalId);
      reversalEntryIds.push(String(posted.entry.entryId));
      reversalEntries.push(posted.entry);
    }

    return {
      reversalEntryIds,
      reversedOriginalEntryIds,
      reversalEntries,
      partial,
      skippedOriginalEntryIds,
    };
  }

  /** Append one audited admin adjustment entry for a dispute resolution. */
  async postDisputeAdjustment(input: {
    companyId: string;
    riderId: string;
    rideId: string;
    disputeId: string;
    adjustmentPaise: number;
    reason: string;
    actorId?: string;
    now?: Date;
    session?: any;
  }): Promise<any> {
    const companyId = clean(input?.companyId, 'companyId');
    const riderId = clean(input?.riderId, 'riderId');
    const rideId = clean(input?.rideId, 'rideId');
    const disputeId = clean(input?.disputeId, 'disputeId');
    const reason = clean(input?.reason, 'reason');
    const amount = Number(input?.adjustmentPaise);
    if (!Number.isSafeInteger(amount) || amount === 0) {
      throw new BadRequestException('adjustmentPaise must be a non-zero safe integer');
    }
    const result = await this.ledger.postEntry({
      companyId,
      riderId,
      type: 'adjustment',
      amountPaise: amount,
      referenceType: 'adjustment',
      referenceId: disputeId,
      rideId,
      description: `Dispute adjustment: ${reason}`,
      occurredAt: input.now,
      ...(input.actorId ? { createdBy: input.actorId } : {}),
      metadata: { disputeId, reason },
      ...(input.now ? { now: input.now } : {}),
      ...(input.session ? { session: input.session } : {}),
    });
    return result.entry;
  }
}
