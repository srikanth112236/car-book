import { ApprovalsService } from './approvals.service';

function makeService() {
  const notifications = { notify: jest.fn().mockResolvedValue({}) };
  const service: any = new ApprovalsService(
    {} as any,
    {} as any,
    {} as any,
    { write: jest.fn() } as any,
    notifications as any,
    { enqueueWebPush: jest.fn().mockResolvedValue(true) } as any,
    { sendToUser: jest.fn().mockResolvedValue({ sent: 1 }) } as any,
  );
  service.companiesWithPending = jest.fn().mockResolvedValue(['comp_test']);
  service.approvalRecipients = jest.fn().mockImplementation((_companyId: string, escalationOnly: boolean) =>
    Promise.resolve(
      escalationOnly
        ? [{ id: 'user_owner', name: 'Owner', email: 'owner@example.com', role: 'TENANT_ADMIN' }]
        : [
            { id: 'user_approver', name: 'Approver', email: 'approver@example.com', role: 'STAFF' },
            { id: 'user_owner', name: 'Owner', email: 'owner@example.com', role: 'TENANT_ADMIN' },
          ],
    ),
  );
  return { service, notifications };
}

describe('Approval reminders and digest', () => {
  it('sends in-app and email reminders and escalates past twice the SLA', async () => {
    const { service, notifications } = makeService();
    service.inbox = jest.fn().mockResolvedValue({
      data: [
        {
          id: 'item_1',
          kind: 'handover',
          title: 'Pickup handover',
          ageHours: 30,
          slaHours: 12,
          bookingNumber: 'BK-1',
          bookingId: 'booking_1',
          deepLink: '/admin/handover/booking_1',
        },
      ],
    });

    const result = await service.sendOverdueReminders();
    expect(result.notifications).toBe(1);
    expect(result.emailNotifications).toBe(1);
    expect(result.escalated).toBe(1);
    expect(notifications.notify).toHaveBeenCalledTimes(2);

    const [, inApp] = notifications.notify.mock.calls[0];
    expect(inApp.userId).toBe('user_owner');
    expect(inApp.event).toBe('approval.escalated');
    expect(inApp.data.escalated).toBe(true);
    expect(inApp.idempotencyKey).toContain('approval.escalated');
    expect(notifications.notify.mock.calls[1][1].channel).toBe('email');
    expect(service.approvalRecipients).toHaveBeenCalledWith('comp_test', true);
  });

  it('creates one daily digest per recipient with pending and overdue counts', async () => {
    const { service, notifications } = makeService();
    service.inbox = jest.fn().mockImplementation((_user: any, query: any) => {
      if (query.overdue) return Promise.resolve({ meta: { total: 2 } });
      return Promise.resolve({
        meta: { total: 3, counts: { pending: 3, byKind: { handover: 2, expense: 1 } } },
      });
    });

    const result = await service.sendApprovalDigest();
    expect(result.digests).toBe(2);
    expect(result.emailDigests).toBe(2);
    expect(notifications.notify).toHaveBeenCalledTimes(4);
    const [companyId, input] = notifications.notify.mock.calls[0];
    expect(companyId).toBe('comp_test');
    expect(input.event).toBe('approval.digest');
    expect(input.body).toContain('3 approvals waiting, 2 overdue');
    expect(input.idempotencyKey).toContain('approval.digest');
  });
});
