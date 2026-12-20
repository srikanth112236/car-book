import { BadRequestException } from '@nestjs/common';

/**
 * Rider payout destination validation + masking (Chunk 8.1 live payouts).
 * Pure rules; encryption/persistence happen in RiderProfileService and
 * decryption only inside the payout batch adapter payload builder.
 */
export type RiderPayoutDestinationMethod = 'bank' | 'upi';

export interface ParsedRiderPayoutDestination {
  method: RiderPayoutDestinationMethod;
  accountHolderName: string;
  bankAccountNumber?: string;
  ifscCode?: string;
  upiId?: string;
  destinationMasked: string;
}

export function maskRiderPayoutDestination(
  method: RiderPayoutDestinationMethod,
  value: string,
): string {
  if (method === 'bank') {
    const digits = String(value ?? '').replace(/\s+/g, '');
    if (!digits) return '********';
    return digits.length <= 4 ? '*'.repeat(digits.length) : `******${digits.slice(-4)}`;
  }
  const upi = String(value ?? '').trim();
  const at = upi.indexOf('@');
  if (at <= 0) return '***';
  const local = upi.slice(0, at);
  const domain = upi.slice(at + 1);
  return `${local.slice(0, Math.min(2, local.length))}***@${domain}`;
}

export function parseRiderPayoutDestination(raw: unknown): ParsedRiderPayoutDestination {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new BadRequestException({
      code: 'PAYOUT_DESTINATION_INVALID',
      message: 'payoutDestination must be an object',
    });
  }
  const source = raw as Record<string, any>;
  const method = String(source.method ?? '').trim().toLowerCase() as RiderPayoutDestinationMethod;
  if (method !== 'bank' && method !== 'upi') {
    throw new BadRequestException({
      code: 'PAYOUT_DESTINATION_INVALID',
      message: 'payoutDestination.method must be bank or upi',
    });
  }
  const accountHolderName = String(source.accountHolderName ?? '').trim();
  if (accountHolderName.length < 2 || accountHolderName.length > 120) {
    throw new BadRequestException({
      code: 'PAYOUT_DESTINATION_INVALID',
      message: 'payoutDestination.accountHolderName must be 2-120 characters',
    });
  }
  if (method === 'bank') {
    const accountNumber = String(source.accountNumber ?? '').trim().replace(/\s+/g, '');
    if (!/^[0-9]{6,18}$/.test(accountNumber)) {
      throw new BadRequestException({
        code: 'PAYOUT_DESTINATION_INVALID',
        message: 'payoutDestination.accountNumber must be 6-18 digits for bank payouts',
      });
    }
    const ifscCode = String(source.ifscCode ?? '').trim().toUpperCase();
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifscCode)) {
      throw new BadRequestException({
        code: 'PAYOUT_DESTINATION_INVALID',
        message: 'payoutDestination.ifscCode must be a valid 11-character IFSC code',
      });
    }
    return {
      method,
      accountHolderName,
      bankAccountNumber: accountNumber,
      ifscCode,
      destinationMasked: maskRiderPayoutDestination('bank', accountNumber),
    };
  }
  const upiId = String(source.upiId ?? '').trim();
  if (!/^[A-Za-z0-9._-]{2,80}@[A-Za-z0-9.-]{2,80}$/.test(upiId)) {
    throw new BadRequestException({
      code: 'PAYOUT_DESTINATION_INVALID',
      message: 'payoutDestination.upiId must be a valid UPI id for upi payouts',
    });
  }
  return {
    method: 'upi',
    accountHolderName,
    upiId,
    destinationMasked: maskRiderPayoutDestination('upi', upiId),
  };
}

/** Builds a provider-safe destination object (actual decrypted values) from rider payout details. */
export function payoutDestinationForProvider(rider: Record<string, any>): {
  accountHolderName: string;
  bankAccountNumber?: string;
  ifscCode?: string;
  upiId?: string;
} | null {
  const details =
    rider?.payoutDetails && typeof rider.payoutDetails === 'object' ? rider.payoutDetails : {};
  const method = String(details.method || rider?.payoutMethod || '').toLowerCase();
  const accountHolderName = String(details.accountHolderName ?? '').trim();
  if (method === 'bank') {
    const bankAccountNumber = String(details.bankAccountNumber ?? '').trim();
    const ifscCode = String(details.ifscCode ?? '').trim(); // may still be encrypted until service decrypts
    if (!bankAccountNumber || !ifscCode || !accountHolderName) return null;
    return { accountHolderName, bankAccountNumber, ifscCode };
  }
  if (method === 'upi') {
    const upiId = String(details.upiId ?? '').trim();
    if (!upiId || !accountHolderName) return null;
    return { accountHolderName, upiId };
  }
  return null;
}
