import { CampaignsService } from './campaigns.service';

describe('CampaignsService email dispatch', () => {
  it('sends campaign email with a real recipient, rich HTML and plain-text fallback', async () => {
    const customers = [
      { _id: 'c1', name: 'Asha Rao', email: 'asha@example.com', phone: '9876543210' },
    ];
    const campaignModel: any = {
      create: jest.fn(async (doc: any) => ({ _id: 'camp1', ...doc })),
    };
    const customerModel: any = {
      find: jest.fn(() => ({
        select: () => ({ lean: async () => customers }),
      })),
    };
    const notifications: any = { notify: jest.fn(async () => ({ _id: 'n1' })) };
    const service = new CampaignsService(campaignModel, customerModel, {} as any, notifications);
    const user: any = { companyId: 'comp1', allBranches: true, branchIds: [], email: 'admin@example.com' };

    const result = await service.dispatchCampaign(user, {
      title: 'Festive offer',
      subject: 'Hello {{customer_name}}',
      htmlContent: '<p>Hi {{customer_name}}, use <b>{{discount_code}}</b> for {{discount_value}} off.</p>',
      discountCode: 'FEST20',
      discountType: 'percentage',
      discountValue: 20,
      targetType: 'specific',
      targetCriteria: { customerIds: ['c1'] },
      channel: 'email',
    });

    expect(result.recipientCount).toBe(1);
    expect(notifications.notify).toHaveBeenCalledWith(
      'comp1',
      expect.objectContaining({
        event: 'marketing.promotional_offer',
        channel: 'email',
        to: 'asha@example.com',
        customerId: 'c1',
        title: 'Hello Asha Rao',
        htmlBody: expect.stringContaining('<b>FEST20</b>'),
        body: expect.not.stringContaining('<'),
        internal: true,
      }),
    );
    const call = notifications.notify.mock.calls[0][1];
    expect(call.data.recipientEmail).toBe('asha@example.com');
    expect(campaignModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: 'email',
        recipientCount: 1,
        recipients: [
          expect.objectContaining({ customerId: 'c1', email: 'asha@example.com', status: 'DELIVERED' }),
        ],
      }),
    );
  });
});
