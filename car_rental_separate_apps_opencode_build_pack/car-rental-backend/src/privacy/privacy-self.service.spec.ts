import { createInMemoryModel } from '../rides/rides/ride-test.models';
import { PrivacySelfService, type PrivacySelfPrincipal } from './privacy-self.service';

const NOW = new Date('2026-12-23T10:00:00.000Z');
const PAST = new Date(NOW.getTime() - 86_400_000);

const CAPTAIN: PrivacySelfPrincipal = {
  companyId: 'comp_a',
  principalType: 'captain',
  principalId: 'rider_1',
};
const CUSTOMER: PrivacySelfPrincipal = {
  companyId: 'comp_a',
  principalType: 'customer',
  principalId: 'cust_1',
};

function buildHarness(seed: {
  kyc?: any[];
  riders?: any[];
  customers?: any[];
  deletions?: any[];
} = {}) {
  const kyc = createInMemoryModel({ name: 'captain_kyc_records' });
  const riders = createInMemoryModel({ name: 'riders' });
  const customers = createInMemoryModel({ name: 'customers' });
  const deletions = createInMemoryModel({
    name: 'privacy_deletion_requests',
    unique: [{ fields: ['requestId'] }],
  });
  for (const row of seed.kyc ?? []) kyc.rows.push({ _id: `k_${kyc.rows.length + 1}`, ...row });
  for (const row of seed.riders ?? []) riders.rows.push({ _id: `r_${riders.rows.length + 1}`, ...row });
  for (const row of seed.customers ?? []) customers.rows.push({ _id: `c_${customers.rows.length + 1}`, ...row });
  for (const row of seed.deletions ?? []) deletions.rows.push({ _id: `d_${deletions.rows.length + 1}`, ...row });

  const notificationPrefs = {
    withdrawPurposes: jest.fn(async () => ({})),
    eraseMine: jest.fn(async () => ({ erased: 1 })),
  };
  const pushDevices = {
    purgeForPrincipal: jest.fn(async () => ({ deleted: 1 })),
  };
  const outbox = {
    enqueue: jest.fn(async (_event: any) => undefined),
  };
  const captainKyc = {
    withdrawKycConsent: jest.fn(async (..._args: any[]) => ({
      hasRecord: true,
      kycStatus: 'identity_verified',
      consentWithdrawnAt: NOW.toISOString(),
      removedPurposes: ['payout_bank_check'],
      remainingPurposes: ['identity_vehicle_check'],
    })),
  };
  const audit = {
    write: jest.fn(async (_entry: any) => undefined),
  };
  const kycProvider = {
    deleteSubjectData: jest.fn(async (_input: any) => undefined),
  };

  const service = new PrivacySelfService(
    deletions.model as any,
    kyc.model as any,
    riders.model as any,
    customers.model as any,
    notificationPrefs as any,
    pushDevices as any,
    outbox as any,
    captainKyc as any,
    audit as any,
    kycProvider as any,
  );
  return {
    service,
    kyc,
    riders,
    customers,
    deletions,
    notificationPrefs,
    pushDevices,
    outbox,
    captainKyc,
    audit,
    kycProvider,
  };
}

describe('PrivacySelfService — consent withdrawal + deletion requests (C5.3–C5.6)', () => {
  describe('POST /privacy/consent/withdraw', () => {
    it('updates notification + KYC flags, emits outbox event and returns restrictions', async () => {
      const h = buildHarness();
      const result = await h.service.withdrawConsent(
        CAPTAIN,
        { purposes: ['milestone_alerts', 'payout_bank_check'] },
        { now: NOW },
      );

      expect(h.notificationPrefs.withdrawPurposes).toHaveBeenCalledWith(
        'comp_a',
        'captain',
        'rider_1',
        ['milestone_alerts', 'payout_bank_check'],
        { now: NOW, actorId: 'rider_1' },
      );
      expect(h.captainKyc.withdrawKycConsent).toHaveBeenCalledWith(
        'comp_a',
        'rider_1',
        ['payout_bank_check'],
        { now: NOW },
      );
      expect(result).toEqual({
        withdrawnPurposes: ['milestone_alerts', 'payout_bank_check'],
        withdrawnAt: NOW.toISOString(),
        activeRestrictions: [
          'payout_claims_blocked',
          'payout_verification_required',
          'milestone_alerts_disabled',
        ],
      });
      expect(h.outbox.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'privacy.consent.withdrawn',
          companyId: 'comp_a',
          payload: expect.objectContaining({
            subjectType: 'captain',
            subjectId: 'rider_1',
            purposes: ['milestone_alerts', 'payout_bank_check'],
            withdrawnAt: NOW.toISOString(),
            activeRestrictions: [
              'payout_claims_blocked',
              'payout_verification_required',
              'milestone_alerts_disabled',
            ],
          }),
        }),
      );
      expect(h.audit.write).toHaveBeenCalledWith(
        expect.objectContaining({
          companyId: 'comp_a',
          action: 'privacy.consent.withdrawn',
          entity: 'privacy.consent',
          entityId: 'captain:rider_1',
          after: expect.objectContaining({
            withdrawnPurposes: ['milestone_alerts', 'payout_bank_check'],
          }),
        }),
      );
    });

    it('handles notification-only withdrawal for customers without touching KYC', async () => {
      const h = buildHarness();
      const result = await h.service.withdrawConsent(
        CUSTOMER,
        { purposes: ['commute_reminders'] },
        { now: NOW },
      );
      expect(h.captainKyc.withdrawKycConsent).not.toHaveBeenCalled();
      expect(h.notificationPrefs.withdrawPurposes).toHaveBeenCalledWith(
        'comp_a',
        'customer',
        'cust_1',
        ['commute_reminders'],
        { now: NOW, actorId: 'cust_1' },
      );
      expect(result.activeRestrictions).toEqual(['commute_reminders_disabled']);
      expect(h.outbox.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'privacy.consent.withdrawn',
          payload: expect.objectContaining({ subjectType: 'customer', subjectId: 'cust_1' }),
        }),
      );
    });

    it('blocks KYC identity withdrawal with payout restrictions and fresh consent requirement', async () => {
      const h = buildHarness();
      const result = await h.service.withdrawConsent(
        CAPTAIN,
        { purposes: ['identity_vehicle_check'] },
        { now: NOW },
      );
      expect(h.captainKyc.withdrawKycConsent).toHaveBeenCalledWith(
        'comp_a',
        'rider_1',
        ['identity_vehicle_check'],
        { now: NOW },
      );
      expect(result.activeRestrictions).toEqual(
        expect.arrayContaining([
          'payout_claims_blocked',
          'identity_verification_required',
          'payout_verification_required',
        ]),
      );
    });
  });

  describe('POST /privacy/deletion-request + GET status', () => {
    it('erases/anonymizes eligible captain data while preserving legally required records under partially_retained', async () => {
      const h = buildHarness({
        kyc: [
          {
            recordId: 'ckr_unverified',
            companyId: 'comp_a',
            captainId: 'rider_1',
            status: 'unverified',
            identityVerified: false,
            bankVerified: false,
            dlMasked: '******1234',
            dlHash: 'hash_dl_unverified',
            providerRefId: 'ref_old',
            expiresAt: PAST,
          },
          {
            recordId: 'ckr_verified',
            companyId: 'comp_a',
            captainId: 'rider_1',
            status: 'identity_verified',
            identityVerified: true,
            bankVerified: true,
            dlMasked: '******5678',
            rcMasked: '******1111',
            bankOrUpiMasked: '******9012',
            dlHash: 'hash_dl_verified',
            rcHash: 'hash_rc_verified',
            bankOrUpiHash: 'hash_bank_verified',
            providerRefId: 'ref_verified',
          },
        ],
        riders: [
          {
            riderId: 'rider_1',
            companyId: 'comp_a',
            fullName: 'Asha Rao',
            phone: '9876543210',
            identityVerified: true,
            email: 'asha@example.com',
            city: 'Bengaluru',
            emergencyContact: { name: 'Rao', phone: '9123456789' },
            payoutMethod: 'upi',
            payoutDestinationMasked: '******9012',
            payoutDetails: { method: 'upi', upiId: 'enc' },
          },
        ],
      });

      const dto = await h.service.createDeletionRequest(CAPTAIN, {}, { now: NOW });
      expect(dto).toMatchObject({
        subjectType: 'captain',
        subjectId: 'rider_1',
        status: 'partially_retained',
        requestedAt: NOW.toISOString(),
        completedAt: NOW.toISOString(),
      });
      expect(dto.requestId).toMatch(/^pdr_/);
      expect(dto.erasedCategories).toEqual(
        expect.arrayContaining([
          'profile',
          'contact',
          'notification_preferences',
          'push_devices',
          'unverified_kyc',
        ]),
      );
      expect(dto.retainedCategories).toEqual(
        expect.arrayContaining([
          'verified_kyc',
          'financial_settlement',
          'trip_records',
          'payout_records',
          'tax_invoice_records',
          'dispute_records',
          'fraud_audit_logs',
        ]),
      );
      expect(dto.reasonCodes).toContain('retained_for_legal_or_settlement');

      // Unverified KYC purged; verified KYC retained minimally without masks/provider refs.
      expect(h.kyc.rows.map((row: any) => row.recordId)).toEqual(['ckr_verified']);
      const verified: any = h.kyc.rows[0];
      expect(verified).toMatchObject({
        status: 'identity_verified',
        identityVerified: true,
        bankVerified: true,
        dlHash: 'hash_dl_verified',
        rcHash: 'hash_rc_verified',
        bankOrUpiHash: 'hash_bank_verified',
        consentPurposes: [],
        consentWithdrawnAt: NOW,
      });
      expect(verified.dlMasked).toBeUndefined();
      expect(verified.rcMasked).toBeUndefined();
      expect(verified.bankOrUpiMasked).toBeUndefined();
      expect(verified.providerRefId).toBeUndefined();

      // Profile anonymized (no raw PII retained on the rider row).
      const rider: any = h.riders.rows[0];
      expect(rider).toMatchObject({
        fullName: 'Deleted Captain',
        phone: 'deleted-rider_1',
        identityVerified: false,
      });
      expect(rider.email).toBeUndefined();
      expect(rider.city).toBeUndefined();
      expect(rider.emergencyContact).toBeUndefined();
      expect(rider.payoutDetails).toBeUndefined();
      expect(rider.payoutMethod).toBeUndefined();
      expect(rider.payoutDestinationMasked).toBeUndefined();

      expect(h.notificationPrefs.eraseMine).toHaveBeenCalledWith('comp_a', 'captain', 'rider_1');
      expect(h.pushDevices.purgeForPrincipal).toHaveBeenCalledWith('comp_a', 'captain', 'rider_1');
      expect(h.kycProvider.deleteSubjectData).toHaveBeenCalledWith(
        expect.objectContaining({ captainId: 'rider_1' }),
      );
      expect(h.outbox.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'privacy.deletion.processor_purge',
          companyId: 'comp_a',
          payload: expect.objectContaining({
            requestId: dto.requestId,
            subjectType: 'captain',
            subjectId: 'rider_1',
            erasedCategories: dto.erasedCategories,
            retainedCategories: dto.retainedCategories,
            reasonCodes: dto.reasonCodes,
          }),
        }),
      );
      expect(h.audit.write).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'privacy.deletion.requested',
          entity: 'privacy.deletionRequest',
          entityId: dto.requestId,
        }),
      );

      const responseJson = JSON.stringify(dto);
      for (const raw of ['Asha Rao', '9876543210', 'asha@example.com', 'ref_verified', '******5678']) {
        expect(responseJson).not.toContain(raw);
      }
      const auditJson = JSON.stringify(h.audit.write.mock.calls);
      for (const raw of ['Asha Rao', '9876543210', 'asha@example.com', '******5678']) {
        expect(auditJson).not.toContain(raw);
      }

      const status = await h.service.getDeletionRequestStatus(CAPTAIN);
      expect(status).toMatchObject({
        requestId: dto.requestId,
        status: 'partially_retained',
        retainedCategories: dto.retainedCategories,
      });
    });

    it('erases/anonymizes customer profile and returns status none when no request exists', async () => {
      const h = buildHarness({
        customers: [
          {
            _id: 'cust_1',
            companyId: 'comp_a',
            customerNumber: 'CUST-1',
            name: 'Ravi Kumar',
            phone: '9123456789',
            email: 'ravi@example.com',
            address: 'MG Road',
            notes: 'VIP',
            status: 'active',
            preferences: { language: 'en' },
            savedAddresses: [{ line1: 'Home' }],
            savedKyc: { pan: 'ABCDE1234F' },
            tags: ['frequent'],
          },
        ],
      });

      expect(await h.service.getDeletionRequestStatus(CUSTOMER)).toEqual({ status: 'none' });

      const dto = await h.service.createDeletionRequest(CUSTOMER, {}, { now: NOW });
      expect(dto).toMatchObject({
        subjectType: 'customer',
        subjectId: 'cust_1',
        status: 'partially_retained',
      });
      expect(dto.erasedCategories).not.toContain('unverified_kyc');
      expect(dto.retainedCategories).toContain('financial_settlement');
      const customer: any = h.customers.rows[0];
      expect(customer).toMatchObject({
        name: 'Deleted customer',
        phone: 'deleted-cust_1',
        status: 'deleted',
        preferences: {},
        savedAddresses: [],
        tags: [],
      });
      expect(customer.email).toBeUndefined();
      expect(customer.address).toBeUndefined();
      expect(customer.notes).toBeUndefined();
      expect(customer.savedKyc).toBeUndefined();
      expect(h.notificationPrefs.eraseMine).toHaveBeenCalledWith('comp_a', 'customer', 'cust_1');
      expect(h.pushDevices.purgeForPrincipal).toHaveBeenCalledWith('comp_a', 'customer', 'cust_1');
      expect(h.kycProvider.deleteSubjectData).not.toHaveBeenCalled();
      expect(h.outbox.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'privacy.deletion.processor_purge',
          payload: expect.objectContaining({ subjectType: 'customer', subjectId: 'cust_1' }),
        }),
      );
      const responseJson = JSON.stringify(dto);
      for (const raw of ['Ravi Kumar', '9123456789', 'ravi@example.com', 'ABCDE1234F']) {
        expect(responseJson).not.toContain(raw);
      }
    });

    it('returns an existing open deletion request without re-running erasure', async () => {
      const h = buildHarness({
        deletions: [
          {
            requestId: 'pdr_open',
            companyId: 'comp_a',
            subjectType: 'captain',
            subjectId: 'rider_1',
            status: 'received',
            requestedAt: NOW,
            completedAt: null,
            retainedCategories: [],
            erasedCategories: [],
            reasonCodes: [],
          },
        ],
      });
      const dto = await h.service.createDeletionRequest(CAPTAIN, {}, { now: NOW });
      expect(dto).toMatchObject({ requestId: 'pdr_open', status: 'received' });
      expect(h.notificationPrefs.eraseMine).not.toHaveBeenCalled();
      expect(h.outbox.enqueue).not.toHaveBeenCalled();
      expect(h.deletions.rows).toHaveLength(1);
    });
  });
});
