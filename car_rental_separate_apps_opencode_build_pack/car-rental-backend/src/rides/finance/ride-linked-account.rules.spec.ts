import { BadRequestException } from '@nestjs/common';
import {
  RIDE_LINKED_ACCOUNT_BLOCKERS,
  buildRideLinkedAccountFingerprint,
  deriveRideLinkedAccountStatus,
  evaluateRideLinkedAccountReadiness,
  maskRideAccountHolderName,
  maskRideBankAccountNumber,
  maskRideUpiId,
  normalizeRideKycStatus,
  parseRideLinkedAccountInput,
} from './ride-linked-account.rules';

const BANK_INPUT = {
  method: 'bank',
  accountHolderName: 'Ravi Kumar',
  accountNumber: '123456789012',
  ifscCode: 'hdfc0001234',
};

const UPI_INPUT = {
  method: 'upi',
  accountHolderName: 'Ravi Kumar',
  upiId: 'ravi.kumar@okaxis',
};

function codeOf(error: any): string | undefined {
  return error?.getResponse?.()?.code;
}

describe('ride linked account rules (Phase 5.1)', () => {
  it('masks bank account numbers, UPI ids and account holder names', () => {
    expect(maskRideBankAccountNumber('123456789012')).toBe('******9012');
    expect(maskRideBankAccountNumber(' 1234 ')).toBe('****');
    expect(maskRideBankAccountNumber('12')).toBe('**');
    expect(maskRideBankAccountNumber('')).toBe('********');
    expect(maskRideUpiId('ravi.kumar@okaxis')).toBe('ra***@okaxis');
    expect(maskRideUpiId('ab@upi')).toBe('ab***@upi');
    expect(maskRideUpiId('bad')).toBe('***');
    expect(maskRideAccountHolderName('Ravi Kumar')).toBe('R***r');
    expect(maskRideAccountHolderName('A')).toBe('*');
    expect(maskRideAccountHolderName('')).toBe('***');
  });

  it('parses valid bank and UPI linked accounts with masked destination and deterministic fingerprint', () => {
    const bank = parseRideLinkedAccountInput(BANK_INPUT);
    expect(bank).toMatchObject({
      method: 'bank',
      accountHolderName: 'Ravi Kumar',
      accountHolderNameMasked: 'R***r',
      bankAccountNumber: '123456789012',
      ifscCode: 'HDFC0001234',
      destinationMasked: '******9012',
    });
    expect(bank.upiId).toBeUndefined();
    expect(bank.fingerprint).toBe(
      buildRideLinkedAccountFingerprint({
        method: 'bank',
        accountHolderName: ' ravi  kumar ',
        bankAccountNumber: '123456 789012',
        ifscCode: 'hdfc0001234',
      }),
    );
    expect(bank.fingerprint).not.toBe(
      buildRideLinkedAccountFingerprint({
        ...BANK_INPUT,
        bankAccountNumber: '123456789013',
      }),
    );

    const upi = parseRideLinkedAccountInput({ ...UPI_INPUT, upiId: ' Ravi.Kumar@okaxis ' });
    expect(upi).toMatchObject({
      method: 'upi',
      upiId: 'Ravi.Kumar@okaxis',
      destinationMasked: 'Ra***@okaxis',
      accountHolderNameMasked: 'R***r',
    });
    expect(upi.bankAccountNumber).toBeUndefined();
    expect(upi.ifscCode).toBeUndefined();
    expect(upi.fingerprint).toBe(buildRideLinkedAccountFingerprint(UPI_INPUT));
    expect(upi.fingerprint).not.toBe(bank.fingerprint);
  });

  it('rejects invalid or mixed linked-account inputs with RIDE_LINKED_ACCOUNT_INVALID', () => {
    const cases: Array<[unknown, string]> = [
      [null, 'Linked account details are required'],
      [{ ...BANK_INPUT, method: 'wallet' }, 'method must be bank or upi'],
      [{ ...BANK_INPUT, accountHolderName: 'R' }, '2-120'],
      [{ ...BANK_INPUT, accountNumber: '123' }, 'accountNumber'],
      [{ ...BANK_INPUT, accountNumber: '1234567890123456789' }, 'accountNumber'],
      [{ ...BANK_INPUT, ifscCode: 'HDFC1001234' }, 'ifscCode'],
      [{ ...BANK_INPUT, upiId: 'ravi@okaxis' }, 'upiId is not allowed'],
      [{ ...UPI_INPUT, accountNumber: '123456789012' }, 'accountNumber and ifscCode'],
      [{ ...UPI_INPUT, ifscCode: 'HDFC0001234' }, 'accountNumber and ifscCode'],
      [{ ...UPI_INPUT, upiId: 'not-a-upi' }, 'upiId must be a valid'],
      [{ ...UPI_INPUT, upiId: 'a@b' }, 'upiId must be a valid'],
    ];
    for (const [input, message] of cases) {
      try {
        parseRideLinkedAccountInput(input);
        throw new Error(`Expected rejection for ${JSON.stringify(input)}`);
      } catch (error) {
        expect(error).toBeInstanceOf(BadRequestException);
        expect(codeOf(error)).toBe('RIDE_LINKED_ACCOUNT_INVALID');
        expect(String((error as any).message)).toContain(message);
      }
    }
  });

  it('normalizes provider KYC statuses into the locked lowercase enum and fails closed on unknown values', () => {
    expect(normalizeRideKycStatus('pending')).toBe('pending');
    expect(normalizeRideKycStatus('IN_REVIEW')).toBe('submitted');
    expect(normalizeRideKycStatus('under-review')).toBe('submitted');
    expect(normalizeRideKycStatus('approved')).toBe('verified');
    expect(normalizeRideKycStatus('Active')).toBe('verified');
    expect(normalizeRideKycStatus('failed')).toBe('rejected');
    expect(normalizeRideKycStatus('mystery')).toBeNull();
    expect(normalizeRideKycStatus('')).toBeNull();
    expect(deriveRideLinkedAccountStatus('verified')).toBe('active');
    expect(deriveRideLinkedAccountStatus('submitted')).toBe('pending_kyc');
    expect(deriveRideLinkedAccountStatus('pending')).toBe('pending_kyc');
    expect(deriveRideLinkedAccountStatus('rejected')).toBe('rejected');
    expect(deriveRideLinkedAccountStatus('unknown')).toBe('pending_kyc');
  });

  it('evaluates payout readiness fail-closed', () => {
    const missing = evaluateRideLinkedAccountReadiness(null, { ok: true, live: false, devMode: true });
    expect(missing).toEqual({
      ready: false,
      kycStatus: 'not_submitted',
      status: 'not_onboarded',
      blockers: [RIDE_LINKED_ACCOUNT_BLOCKERS.linkedAccountMissing],
    });
    const missingUnconfigured = evaluateRideLinkedAccountReadiness(null, {
      ok: false,
      reasonCode: 'PAYOUT_PROVIDER_NOT_CONFIGURED',
    });
    expect(missingUnconfigured.blockers).toEqual([
      RIDE_LINKED_ACCOUNT_BLOCKERS.linkedAccountMissing,
      'PAYOUT_PROVIDER_NOT_CONFIGURED',
    ]);

    const live = { ok: true, live: true, devMode: false };
    const dev = { ok: true, live: false, devMode: true };
    const verifiedLive = evaluateRideLinkedAccountReadiness(
      { kycStatus: 'verified', live: true, devMode: false, status: 'active' },
      live,
    );
    expect(verifiedLive).toEqual({ ready: true, kycStatus: 'verified', status: 'active', blockers: [] });

    expect(
      evaluateRideLinkedAccountReadiness(
        { kycStatus: 'verified', live: true, devMode: false },
        dev,
      ).blockers,
    ).toContain(RIDE_LINKED_ACCOUNT_BLOCKERS.providerNotLive);

    expect(
      evaluateRideLinkedAccountReadiness(
        { kycStatus: 'pending', live: true, devMode: false },
        live,
      ),
    ).toMatchObject({
      ready: false,
      kycStatus: 'pending',
      status: 'pending_kyc',
      blockers: [RIDE_LINKED_ACCOUNT_BLOCKERS.kycNotVerified],
    });

    expect(
      evaluateRideLinkedAccountReadiness(
        { kycStatus: 'rejected', live: true, devMode: false },
        live,
      ),
    ).toMatchObject({
      ready: false,
      kycStatus: 'rejected',
      status: 'rejected',
      blockers: [RIDE_LINKED_ACCOUNT_BLOCKERS.kycRejected],
    });

    expect(
      evaluateRideLinkedAccountReadiness(
        { kycStatus: 'verified', live: false, devMode: true },
        undefined,
      ).blockers,
    ).toEqual([RIDE_LINKED_ACCOUNT_BLOCKERS.providerNotLive]);

    expect(
      evaluateRideLinkedAccountReadiness(
        { kycStatus: 'verified', live: true, devMode: false },
        { ok: false, reasonCode: 'PAYOUT_PROVIDER_NOT_CONFIGURED' },
      ).blockers,
    ).toEqual(['PAYOUT_PROVIDER_NOT_CONFIGURED']);
  });
});
