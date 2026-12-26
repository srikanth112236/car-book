import { MockVerificationProvider } from './mock-verification.provider';
import { UnavailableVerificationProvider } from './unavailable-verification.provider';

describe('Captain KYC verification providers (C2.1)', () => {
  it('mock provider verifies DL/RC deterministically with opaque refs and reject sentinel', async () => {
    const provider = new MockVerificationProvider();
    expect(provider.live).toBe(false);
    const dl = await provider.verifyDl({ dlNumber: 'KA0120230001234', holderName: 'Asha Rao' });
    const rc = await provider.verifyRc({ rcNumber: 'KA01AB1234', holderName: 'Asha Rao' });
    expect(dl).toMatchObject({ verified: true, provider: provider.name, providerRefId: expect.stringMatching(/^mock_dl_/) });
    expect(rc).toMatchObject({ verified: true, provider: provider.name, providerRefId: expect.stringMatching(/^mock_rc_/) });
    expect(JSON.stringify([dl, rc])).not.toContain('KA0120230001234');
    expect(JSON.stringify([dl, rc])).not.toContain('KA01AB1234');
    expect(
      await provider.verifyDl({ dlNumber: 'KA0120230001234', holderName: 'Reject Test' }),
    ).toMatchObject({ verified: false, reasonCode: 'MOCK_DL_REJECTED' });
  });

  it('mock provider runs a one-time DigiLocker session bound to the captain', async () => {
    const provider = new MockVerificationProvider();
    const started = await provider.startDigiLockerSession({
      captainId: 'cap_1',
      purposes: ['identity_vehicle_check'],
    });
    expect(started.sessionId).toMatch(/^mock_dl_/);
    expect(started.redirectUrl).toContain(started.sessionId);

    const wrong = await provider.completeDigiLockerSession({
      sessionId: started.sessionId,
      captainId: 'cap_other',
    });
    expect(wrong).toMatchObject({ verified: false, reasonCode: 'DIGILOCKER_SESSION_NOT_FOUND' });

    const completed = await provider.completeDigiLockerSession({
      sessionId: started.sessionId,
      captainId: 'cap_1',
    });
    expect(completed).toMatchObject({ verified: true, providerRefId: expect.stringMatching(/^mock_dl_verified_/) });
    expect(completed.dlNumber).toMatch(/^KA012023\d{7}$/);
    expect(completed.rcNumber).toMatch(/^KA01AB\d{4}$/);
    expect(completed.dlHolderName).toBeTruthy();
    expect(completed.rcHolderName).toBe(completed.dlHolderName);

    const replay = await provider.completeDigiLockerSession({
      sessionId: started.sessionId,
      captainId: 'cap_1',
    });
    expect(replay.verified).toBe(false);
  });

  it('mock provider verifies bank/UPI and supports erasure hook', async () => {
    const provider = new MockVerificationProvider();
    const bank = await provider.verifyBankOrUpi({
      method: 'bank',
      accountHolderName: 'Asha Rao',
      accountNumber: '123456789012',
      ifscCode: 'HDFC0001234',
    });
    expect(bank.verified).toBe(true);
    expect(bank.providerRefId).toMatch(/^mock_bank_/);
    expect(JSON.stringify(bank)).not.toContain('123456789012');
    const upi = await provider.verifyBankOrUpi({
      method: 'upi',
      accountHolderName: 'Asha Rao',
      upiId: 'asha@okaxis',
    });
    expect(upi.verified).toBe(true);
    expect(
      await provider.verifyBankOrUpi({
        method: 'upi',
        accountHolderName: 'Fail Test',
        upiId: 'asha@okaxis',
      }),
    ).toMatchObject({ verified: false, reasonCode: 'MOCK_BANK_REJECTED' });
    await expect(
      provider.deleteSubjectData({ captainId: 'cap_1' }),
    ).resolves.toBeUndefined();
  });

  it('unavailable adapter fails closed for every operation', async () => {
    const provider = new UnavailableVerificationProvider();
    const calls = [
      () => provider.verifyDl({ dlNumber: 'KA0120230001234' }),
      () => provider.verifyRc({ rcNumber: 'KA01AB1234' }),
      () => provider.startDigiLockerSession({ captainId: 'cap_1', purposes: [] }),
      () => provider.completeDigiLockerSession({ sessionId: 's', captainId: 'cap_1' }),
      () =>
        provider.verifyBankOrUpi({
          method: 'upi',
          accountHolderName: 'Asha Rao',
          upiId: 'asha@okaxis',
        }),
    ];
    for (const call of calls) {
      await expect(call()).rejects.toThrow('KYC_PROVIDER_NOT_CONFIGURED');
    }
  });
});
