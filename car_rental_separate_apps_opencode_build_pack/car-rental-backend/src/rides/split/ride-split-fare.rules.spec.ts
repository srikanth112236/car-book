import {
  allocateRideSplitRefund,
  applyRideSplitInviteShortfall,
  buildRideSplitInviteToken,
  buildRideSplitReceiptId,
  deterministicRideSplitId,
  deterministicRideSplitInviteId,
  deterministicRideSplitPaymentId,
  hashRideSplitPhone,
  normalizeRideSplitPhone,
  resolveRideSplitConfig,
  validateRideSplitInvites,
  verifyRideSplitInviteToken,
} from './ride-split-fare.rules';

describe('ride split fare rules (P2.1)', () => {
  const config = resolveRideSplitConfig({});

  it('normalizes Indian phones, hashes without storing raw numbers, and clamps env config', () => {
    expect(normalizeRideSplitPhone('+91 98765 43210')).toBe('9876543210');
    expect(normalizeRideSplitPhone('09876543210')).toBe('9876543210');
    expect(normalizeRideSplitPhone('12345')).toBeNull();
    expect(normalizeRideSplitPhone('5876543210')).toBeNull();
    const hash = hashRideSplitPhone('comp_a', '9876543210');
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(hash).not.toContain('9876543210');
    expect(hash).toBe(hashRideSplitPhone('comp_a', '+91 98765 43210'));
    expect(hash).not.toBe(hashRideSplitPhone('comp_b', '9876543210'));
    expect(() => hashRideSplitPhone('comp_a', 'bad')).toThrow();

    expect(config).toMatchObject({
      maxInvites: 5,
      minSharePaise: 1000,
      inviteTtlMinutes: 1440,
      failurePolicy: 'inviter_covers',
    });
    expect(
      resolveRideSplitConfig({
        RIDE_SPLIT_MAX_INVITES: '99',
        RIDE_SPLIT_MIN_SHARE_PAISE: '5',
        RIDE_SPLIT_INVITE_TTL_MINUTES: '60',
        RIDE_SPLIT_FAILURE_POLICY: 'unknown',
      }),
    ).toMatchObject({
      maxInvites: 10,
      minSharePaise: 100,
      inviteTtlMinutes: 60,
      failurePolicy: 'inviter_covers',
    });
  });

  it('validates invite shares against the payable and computes the inviter remainder', () => {
    const splitId = deterministicRideSplitId('comp_a', 'ride_1');
    const draft = validateRideSplitInvites({
      companyId: 'comp_a',
      splitId,
      totalPayablePaise: 10000,
      invites: [
        { phone: '9876543210', sharePaise: 2500 },
        { phone: '9123456780', sharePaise: 2500 },
      ],
      config,
    });
    expect(draft).toMatchObject({
      totalPayablePaise: 10000,
      invitedTotalPaise: 5000,
      inviterSharePaise: 5000,
    });
    expect(draft.invites).toHaveLength(2);
    expect(JSON.stringify(draft)).not.toContain('9876543210');
    expect(draft.invites[0].inviteePhoneHash).toMatch(/^[a-f0-9]{64}$/);
    expect(draft.invites[0].inviteId).toBe(
      deterministicRideSplitInviteId(splitId, draft.invites[0].inviteePhoneHash),
    );

    const err = (invites: any) => {
      try {
        validateRideSplitInvites({
          companyId: 'comp_a',
          splitId,
          totalPayablePaise: 10000,
          invites,
          config,
        });
        return null;
      } catch (error: any) {
        return error?.getResponse?.();
      }
    };
    expect(err([])).toMatchObject({ code: 'RIDE_SPLIT_INVALID', reasonCode: 'NO_INVITES' });
    expect(err([{ phone: '9876543210', sharePaise: 500 }])).toMatchObject({
      reasonCode: 'SHARE_BELOW_MIN',
    });
    expect(
      err([
        { phone: '9876543210', sharePaise: 2500 },
        { phone: '9876543210', sharePaise: 2500 },
      ]),
    ).toMatchObject({ reasonCode: 'DUPLICATE_INVITEE' });
    expect(err([{ phone: '123', sharePaise: 2000 }])).toMatchObject({ reasonCode: 'INVALID_PHONE' });
    expect(
      err([
        { phone: '9876543210', sharePaise: 6000 },
        { phone: '9123456780', sharePaise: 5000 },
      ]),
    ).toMatchObject({ reasonCode: 'EXCEEDS_TOTAL' });
    expect(
      err(
        Array.from({ length: 6 }, (_, index) => ({
          phone: `98765432${String(index).padStart(2, '0')}`,
          sharePaise: 1000,
        })),
      ),
    ).toMatchObject({ reasonCode: 'TOO_MANY_INVITES' });
  });

  it('builds stable ids, receipt ids and verifies expiring invite capability tokens', () => {
    expect(deterministicRideSplitId('comp_a', 'ride_1')).toMatch(/^rsp_[a-f0-9]{20}$/);
    expect(deterministicRideSplitPaymentId({ splitId: 'rsp_1', role: 'inviter', sequence: 0 })).toMatch(
      /^rspt_[a-f0-9]{20}$/,
    );
    expect(deterministicRideSplitPaymentId({ splitId: 'rsp_1', role: 'inviter', sequence: 1 })).not.toBe(
      deterministicRideSplitPaymentId({ splitId: 'rsp_1', role: 'inviter', sequence: 0 }),
    );
    expect(
      buildRideSplitReceiptId({ splitId: 'rsp_1', paymentId: 'rspt_1', providerPaymentId: 'pay_1' }),
    ).toMatch(/^rsrc_[a-f0-9]{20}$/);

    const now = new Date('2026-12-21T07:00:00.000Z');
    const expiresAt = new Date('2026-12-22T07:00:00.000Z');
    const token = buildRideSplitInviteToken({
      rideId: 'ride_1',
      inviteId: 'rsi_1',
      expiresAt,
      secret: 'secret_a',
    });
    expect(
      verifyRideSplitInviteToken({
        token,
        rideId: 'ride_1',
        inviteId: 'rsi_1',
        now,
        secret: 'secret_a',
      }),
    ).toBe(true);
    expect(
      verifyRideSplitInviteToken({
        token,
        rideId: 'ride_2',
        inviteId: 'rsi_1',
        now,
        secret: 'secret_a',
      }),
    ).toBe(false);
    expect(
      verifyRideSplitInviteToken({
        token,
        rideId: 'ride_1',
        inviteId: 'rsi_1',
        now: new Date('2026-12-23T07:00:00.000Z'),
        secret: 'secret_a',
      }),
    ).toBe(false);
    expect(
      verifyRideSplitInviteToken({
        token,
        rideId: 'ride_1',
        inviteId: 'rsi_1',
        now,
        secret: 'other_secret',
      }),
    ).toBe(false);
  });

  it('moves unpaid shares to the inviter and allocates refunds proportionally', () => {
    expect(
      applyRideSplitInviteShortfall({
        inviterSharePaise: 4000,
        invitedTotalPaise: 6000,
        sharePaise: 3000,
      }),
    ).toEqual({ inviterSharePaise: 7000, invitedTotalPaise: 3000, coveredPaise: 3000 });

    const parts = [
      { key: 'inviter', paidPaise: 6000 },
      { key: 'invitee', paidPaise: 4000 },
    ];
    expect(allocateRideSplitRefund({ parts, refundPaise: 5000 })).toEqual([
      { key: 'inviter', refundPaise: 3000 },
      { key: 'invitee', refundPaise: 2000 },
    ]);
    const third = allocateRideSplitRefund({
      parts: [
        { key: 'a', paidPaise: 3333 },
        { key: 'b', paidPaise: 3333 },
        { key: 'c', paidPaise: 3334 },
      ],
      refundPaise: 100,
    });
    expect(third.reduce((sum, entry) => sum + entry.refundPaise, 0)).toBe(100);
    expect(allocateRideSplitRefund({ parts, refundPaise: 999999 })).toEqual([
      { key: 'inviter', refundPaise: 6000 },
      { key: 'invitee', refundPaise: 4000 },
    ]);
    expect(allocateRideSplitRefund({ parts, refundPaise: 0 })).toEqual([
      { key: 'inviter', refundPaise: 0 },
      { key: 'invitee', refundPaise: 0 },
    ]);
  });
});
