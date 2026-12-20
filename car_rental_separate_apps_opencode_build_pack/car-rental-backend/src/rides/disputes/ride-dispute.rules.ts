import { BadRequestException, UnprocessableEntityException } from '@nestjs/common';

/**
 * Pure Local Rides dispute resolution rules (Phase 3.5).
 *
 * Actions map to locked ride transitions:
 * - reject: disputed -> completed (no money movement)
 * - adjust: disputed -> completed (signed rider ledger adjustment)
 * - refund: disputed -> refunded (reversal ledger entries; full or pro-rata partial)
 * - close:  disputed -> closed (no money movement)
 */

export interface RideDisputeResolutionEvaluation {
  action: 'reject' | 'refund' | 'adjust' | 'close';
  disputeStatus: 'resolved' | 'rejected';
  nextRideStatus: 'completed' | 'refunded' | 'closed';
  refundPaise: number;
  adjustmentPaise: number;
  reverseLedgerEntries: boolean;
  postAdjustment: boolean;
  resolution: string;
}

export function normalizeRideDisputeEvidenceRefs(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const out: string[] = [];
  for (const raw of input) {
    const text = String(raw ?? '').trim();
    if (!text) continue;
    if (text.length > 200) {
      throw new BadRequestException('evidenceRefs entries must be 200 characters or fewer');
    }
    if (!out.includes(text)) out.push(text);
  }
  if (out.length > 10) throw new BadRequestException('evidenceRefs supports at most 10 references');
  return out;
}

export function evaluateRideDisputeResolution(input: {
  action: string;
  refundPaise?: number | null;
  adjustmentPaise?: number | null;
  totalChargePaise: number;
  note?: string | null;
}): RideDisputeResolutionEvaluation {
  const action = String(input?.action ?? '').trim().toLowerCase();
  if (!['reject', 'refund', 'adjust', 'close'].includes(action)) {
    throw new BadRequestException('action must be one of reject, refund, adjust, close');
  }
  const totalChargeRaw = Number(input.totalChargePaise);
  const totalChargePaise =
    Number.isSafeInteger(totalChargeRaw) && totalChargeRaw > 0 ? totalChargeRaw : 0;
  const note = input.note !== undefined && input.note !== null ? String(input.note).trim() : '';
  if (note.length > 500) throw new BadRequestException('note must be 500 characters or fewer');

  if (action === 'reject' || action === 'close') {
    if (input.refundPaise !== undefined && input.refundPaise !== null && Number(input.refundPaise) !== 0) {
      throw new BadRequestException('reject/close actions cannot include a refund amount');
    }
    if (input.adjustmentPaise !== undefined && input.adjustmentPaise !== null && Number(input.adjustmentPaise) !== 0) {
      throw new BadRequestException('reject/close actions cannot include an adjustment amount');
    }
    return {
      action: action as 'reject' | 'close',
      disputeStatus: action === 'reject' ? 'rejected' : 'resolved',
      nextRideStatus: action === 'reject' ? 'completed' : 'closed',
      refundPaise: 0,
      adjustmentPaise: 0,
      reverseLedgerEntries: false,
      postAdjustment: false,
      resolution: note || (action === 'reject' ? 'Dispute rejected' : 'Dispute closed'),
    };
  }

  if (action === 'refund') {
    if (input.adjustmentPaise !== undefined && input.adjustmentPaise !== null && Number(input.adjustmentPaise) !== 0) {
      throw new BadRequestException('refund action cannot include an adjustment amount');
    }
    if (totalChargePaise <= 0) {
      throw new UnprocessableEntityException({
        code: 'RIDE_REFUND_NOT_ALLOWED',
        message: 'Ride has no refundable charge',
      });
    }
    const explicit =
      input.refundPaise !== undefined && input.refundPaise !== null ? Number(input.refundPaise) : undefined;
    const refundPaise = explicit !== undefined ? explicit : totalChargePaise;
    if (!Number.isSafeInteger(refundPaise) || refundPaise <= 0 || refundPaise > totalChargePaise) {
      throw new UnprocessableEntityException({
        code: 'RIDE_REFUND_NOT_ALLOWED',
        message: `refundPaise must be an integer between 1 and the locked total charge ${totalChargePaise}`,
        totalChargePaise,
      });
    }
    return {
      action: 'refund',
      disputeStatus: 'resolved',
      nextRideStatus: 'refunded',
      refundPaise,
      adjustmentPaise: 0,
      reverseLedgerEntries: true,
      postAdjustment: false,
      resolution: note || 'Dispute refund approved',
    };
  }

  // adjust
  if (input.refundPaise !== undefined && input.refundPaise !== null && Number(input.refundPaise) !== 0) {
    throw new BadRequestException('adjust action cannot include a refund amount');
  }
  const adjustmentRaw = Number(input.adjustmentPaise);
  if (!Number.isSafeInteger(adjustmentRaw) || adjustmentRaw === 0) {
    throw new BadRequestException('adjust action requires a non-zero safe integer adjustmentPaise');
  }
  return {
    action: 'adjust',
    disputeStatus: 'resolved',
    nextRideStatus: 'completed',
    refundPaise: 0,
    adjustmentPaise: adjustmentRaw,
    reverseLedgerEntries: false,
    postAdjustment: true,
    resolution: note || 'Dispute adjusted',
  };
}
