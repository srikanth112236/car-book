import { BadRequestException, UnprocessableEntityException } from '@nestjs/common';
import {
  evaluateRideDisputeResolution,
  normalizeRideDisputeEvidenceRefs,
} from './ride-dispute.rules';

describe('ride dispute rules (Phase 3.5)', () => {
  it('normalizes evidence refs with dedupe/length/cap validation', () => {
    expect(normalizeRideDisputeEvidenceRefs(undefined)).toEqual([]);
    expect(normalizeRideDisputeEvidenceRefs([' ev_1 ', 'ev_1', '', 'ev_2'])).toEqual(['ev_1', 'ev_2']);
    expect(() => normalizeRideDisputeEvidenceRefs(['x'.repeat(201)])).toThrow(BadRequestException);
    expect(() => normalizeRideDisputeEvidenceRefs(Array.from({ length: 11 }, (_, i) => `e${i}`))).toThrow(
      BadRequestException,
    );
  });

  it('maps actions to locked transitions and validates refund/adjustment amounts', () => {
    expect(evaluateRideDisputeResolution({ action: 'reject', totalChargePaise: 7400, note: 'no evidence' })).toMatchObject({
      action: 'reject',
      disputeStatus: 'rejected',
      nextRideStatus: 'completed',
      refundPaise: 0,
      adjustmentPaise: 0,
      reverseLedgerEntries: false,
      postAdjustment: false,
      resolution: 'no evidence',
    });
    expect(evaluateRideDisputeResolution({ action: 'close', totalChargePaise: 7400 })).toMatchObject({
      action: 'close',
      disputeStatus: 'resolved',
      nextRideStatus: 'closed',
      resolution: 'Dispute closed',
    });
    expect(evaluateRideDisputeResolution({ action: 'refund', totalChargePaise: 7400 })).toMatchObject({
      action: 'refund',
      disputeStatus: 'resolved',
      nextRideStatus: 'refunded',
      refundPaise: 7400,
      reverseLedgerEntries: true,
    });
    expect(
      evaluateRideDisputeResolution({ action: 'refund', refundPaise: 3000, totalChargePaise: 7400 }),
    ).toMatchObject({ refundPaise: 3000, reverseLedgerEntries: true });
    expect(
      evaluateRideDisputeResolution({
        action: 'adjust',
        adjustmentPaise: -500,
        totalChargePaise: 7400,
        note: 'adjust fare',
      }),
    ).toMatchObject({
      action: 'adjust',
      disputeStatus: 'resolved',
      nextRideStatus: 'completed',
      adjustmentPaise: -500,
      postAdjustment: true,
      resolution: 'adjust fare',
    });

    expect(() => evaluateRideDisputeResolution({ action: 'bogus', totalChargePaise: 7400 })).toThrow(
      BadRequestException,
    );
    expect(() => evaluateRideDisputeResolution({ action: 'reject', refundPaise: 100, totalChargePaise: 7400 })).toThrow(
      BadRequestException,
    );
    expect(() => evaluateRideDisputeResolution({ action: 'refund', refundPaise: 7401, totalChargePaise: 7400 })).toThrow(
      UnprocessableEntityException,
    );
    expect(() => evaluateRideDisputeResolution({ action: 'refund', refundPaise: 0, totalChargePaise: 7400 })).toThrow(
      UnprocessableEntityException,
    );
    expect(() => evaluateRideDisputeResolution({ action: 'refund', totalChargePaise: 0 })).toThrow(
      UnprocessableEntityException,
    );
    expect(() => evaluateRideDisputeResolution({ action: 'adjust', adjustmentPaise: 0, totalChargePaise: 7400 })).toThrow(
      BadRequestException,
    );
    expect(() =>
      evaluateRideDisputeResolution({ action: 'refund', refundPaise: 100, adjustmentPaise: 100, totalChargePaise: 7400 }),
    ).toThrow(BadRequestException);
  });
});
