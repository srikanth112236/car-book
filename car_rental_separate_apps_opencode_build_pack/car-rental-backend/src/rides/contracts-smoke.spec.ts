import 'reflect-metadata';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { ProofMediaUploadDto } from '../delivery/contracts/rider.dto';
import { RidePoolConsentDto } from './rides/ride-customer.controller';
import { toRidePaymentStatusDto } from './finance/ride-payment.service';

describe('rides shared API contract smoke checks', () => {
  it.each(['pickup', 'drop', 'rto'] as const)(
    'ProofMediaUploadDto accepts stage=%s',
    async (stage) => {
      const dto = plainToInstance(ProofMediaUploadDto, {
        stage,
        kind: 'photo',
        fileName: 'proof-seal.jpg',
        mimeType: 'image/jpeg',
        dataBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB',
      });
      const errors = await validate(dto);
      expect(errors).toHaveLength(0);
    },
  );

  it('ProofMediaUploadDto rejects invalid stage', async () => {
    const dto = plainToInstance(ProofMediaUploadDto, {
      stage: 'delivery',
      kind: 'photo',
      fileName: 'proof-seal.jpg',
      mimeType: 'image/jpeg',
      dataBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB',
    });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'stage')).toBe(true);
  });

  it.each(['accept', 'decline'])('RidePoolConsentDto accepts decision=%s', async (decision) => {
    const dto = plainToInstance(RidePoolConsentDto, { requestId: 'req_1', decision });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });

  it('toRidePaymentStatusDto matches shared RidePaymentStatusDto keys', () => {
    const dto = toRidePaymentStatusDto({
      rideId: 'ride_smoke_1',
      status: 'completed',
      payment: { mode: 'upi', status: 'pending' },
      fare: { totalPaise: 15000 },
    });
    expect(dto).toEqual(
      expect.objectContaining({
        rideId: 'ride_smoke_1',
        mandatoryPlatformPay: expect.any(Boolean),
        status: expect.any(String),
        amountDuePaise: expect.any(Number),
        amountPaidPaise: expect.any(Number),
        personalQrWarning: expect.any(String),
      }),
    );
  });
});
