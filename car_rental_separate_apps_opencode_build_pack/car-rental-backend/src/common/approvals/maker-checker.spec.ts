import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { assertIndependentApprover } from './maker-checker';

describe('central maker-checker policy', () => {
  it('allows a different team member without an override reason', () => {
    expect(
      assertIndependentApprover({
        actorId: 'approver',
        requesterId: 'requester',
        forbiddenMessage: 'A different team member must decide this',
      }),
    ).toBe(false);
  });

  it('blocks the requester when self-approval override is not allowed', () => {
    expect(() =>
      assertIndependentApprover({
        actorId: 'same-user',
        requesterId: 'same-user',
        forbiddenMessage: 'A different team member must decide this',
      }),
    ).toThrow(ForbiddenException);
  });

  it('requires an auditable reason of at least five characters for an allowed self-override', () => {
    expect(() =>
      assertIndependentApprover({
        actorId: 'owner',
        requesterId: 'owner',
        forbiddenMessage: 'A different team member must decide this',
        allowOverride: true,
        overrideReason: ' ok ',
        overridePrompt: 'Enter a reason',
      }),
    ).toThrow(BadRequestException);

    expect(
      assertIndependentApprover({
        actorId: 'owner',
        requesterId: 'owner',
        forbiddenMessage: 'A different team member must decide this',
        allowOverride: true,
        overrideReason: 'Owner reviewed the source documents',
      }),
    ).toBe(true);
  });

  it('allows override only when policy enables it and a valid reason is supplied', () => {
    expect(() =>
      assertIndependentApprover({
        actorId: 'owner',
        requesterId: 'owner',
        forbiddenMessage: 'blocked',
        allowOverride: false,
        overrideReason: 'Owner reviewed the source documents',
      }),
    ).toThrow(ForbiddenException);
    expect(() =>
      assertIndependentApprover({
        actorId: 'owner',
        requesterId: 'owner',
        forbiddenMessage: 'blocked',
        allowOverride: true,
        overrideReason: '   ',
      }),
    ).toThrow(BadRequestException);
  });
});
