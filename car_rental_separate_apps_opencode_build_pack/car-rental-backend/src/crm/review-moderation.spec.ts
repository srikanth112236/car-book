import { BadRequestException } from '@nestjs/common';
import { CrmService } from './crm.service';

describe('review moderation', () => {
  it('publishes a review with a staff response and resolves a driver dispute', async () => {
    const review: any = {
      _id: 'r1',
      companyId: 'comp1',
      status: 'pending',
      staffResponse: undefined,
      driverDispute: { status: 'open', reason: 'late pickup' },
      save: jest.fn(async () => undefined),
    };
    const svc: any = Object.create(CrmService.prototype);
    svc.reviews = { findOne: jest.fn(async () => review) };

    await svc.updateReview(
      { companyId: 'comp1', permissions: ['customers.edit'] } as any,
      'r1',
      { status: 'published', staffResponse: 'Thank you', disputeStatus: 'resolved' },
    );

    expect(review.status).toBe('published');
    expect(review.staffResponse).toBe('Thank you');
    expect(review.driverDispute.status).toBe('resolved');
    expect(review.driverDispute.resolvedAt).toBeInstanceOf(Date);
    expect(review.save).toHaveBeenCalled();
  });

  it('rejects an invalid review status', async () => {
    const svc: any = Object.create(CrmService.prototype);
    svc.reviews = { findOne: jest.fn(async () => ({ save: jest.fn() })) };
    await expect(
      svc.updateReview({ companyId: 'comp1', permissions: [] } as any, 'r1', { status: 'live' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
