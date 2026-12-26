import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  DigiLockerSessionDto,
  VerifyBankDto,
  VerifyVehicleDlDto,
} from './dto/captain-kyc.dto';
import { CreateDeletionRequestDto, WithdrawConsentDto } from '../privacy/dto/privacy-self.dto';

async function errorsOf<T extends object>(cls: new () => T, payload: Record<string, any>): Promise<string[]> {
  const dto = plainToInstance(cls, payload);
  const errors = await validate(dto as any);
  const flatten = (items: any[]): string[] =>
    items.flatMap((error) => [
      ...Object.keys(error.constraints ?? {}),
      ...flatten(error.children ?? []),
    ]);
  return flatten(errors);
}

describe('captain KYC + privacy DTO contracts (C0.2)', () => {
  it('accepts a valid DL/RC verification payload with explicit or omitted consent flag', async () => {
    const valid = {
      dlNumber: 'KA0120230001234',
      rcNumber: 'KA01AB1234',
      dlHolderName: 'Asha Rao',
      rcHolderName: 'Asha Rao',
    };
    expect(await errorsOf(VerifyVehicleDlDto, valid)).toEqual([]);
    expect(
      await errorsOf(VerifyVehicleDlDto, {
        ...valid,
        consentGiven: true,
        consentPurposes: ['identity_vehicle_check'],
      }),
    ).toEqual([]);
    expect(await errorsOf(VerifyVehicleDlDto, { ...valid, consentGiven: false })).toEqual([]);
  });

  it('rejects blank required DL/RC fields and unknown purposes', async () => {
    const base = {
      dlNumber: 'KA0120230001234',
      rcNumber: 'KA01AB1234',
      dlHolderName: 'Asha Rao',
      rcHolderName: 'Asha Rao',
    };
    expect((await errorsOf(VerifyVehicleDlDto, { ...base, dlNumber: '   ' })).length).toBeGreaterThan(0);
    expect(await errorsOf(VerifyVehicleDlDto, { ...base, rcNumber: undefined })).toContain('isDefined');
    expect(
      (await errorsOf(VerifyVehicleDlDto, { ...base, consentPurposes: ['payout_bank_check', 'offers_and_savings'] }))
        .length,
    ).toBeGreaterThan(0);
  });

  it('validates DigiLocker and bank verification payload structure', async () => {
    expect(await errorsOf(DigiLockerSessionDto, { action: 'start', consentGiven: true })).toEqual([]);
    expect(await errorsOf(DigiLockerSessionDto, { action: 'complete', sessionId: 'sess_1' })).toEqual([]);
    expect((await errorsOf(DigiLockerSessionDto, { action: 'bogus' })).length).toBeGreaterThan(0);
    expect(await errorsOf(VerifyBankDto, { method: 'upi', accountHolderName: 'Asha Rao', upiId: 'asha@okaxis' })).toEqual(
      [],
    );
    expect(await errorsOf(VerifyBankDto, { method: 'bank', accountHolderName: 'Asha Rao' })).toEqual([]);
    expect((await errorsOf(VerifyBankDto, { method: 'card', accountHolderName: 'Asha Rao' })).length).toBeGreaterThan(0);
    expect((await errorsOf(VerifyBankDto, { method: 'upi', accountHolderName: '   ' })).length).toBeGreaterThan(0);
  });

  it('validates consent withdrawal purposes and deletion request notes', async () => {
    expect(
      await errorsOf(WithdrawConsentDto, {
        purposes: ['commute_reminders', 'offers_and_savings', 'milestone_alerts', 'identity_vehicle_check', 'payout_bank_check'],
      }),
    ).toEqual([]);
    expect((await errorsOf(WithdrawConsentDto, { purposes: [] })).length).toBeGreaterThan(0);
    expect((await errorsOf(WithdrawConsentDto, { purposes: ['unknown'] })).length).toBeGreaterThan(0);
    expect(
      (await errorsOf(WithdrawConsentDto, { purposes: ['milestone_alerts', 'milestone_alerts'] })).length,
    ).toBeGreaterThan(0);
    expect(await errorsOf(CreateDeletionRequestDto, {})).toEqual([]);
    expect(await errorsOf(CreateDeletionRequestDto, { reason: 'Please delete my data' })).toEqual([]);
    expect((await errorsOf(CreateDeletionRequestDto, { reason: 'x'.repeat(501) })).length).toBeGreaterThan(0);
  });
});
