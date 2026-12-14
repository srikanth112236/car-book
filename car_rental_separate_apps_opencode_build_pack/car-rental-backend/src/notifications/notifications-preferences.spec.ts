import { NotificationsService } from './notifications.service';

const USER_ID = '507f1f77bcf86cd799439011';

function service(preferences: Record<string, any>) {
  const svc: any = Object.create(NotificationsService.prototype);
  svc.users = {
    findOne: jest.fn(() => ({
      select: () => ({ lean: async () => ({ notificationPreferences: preferences }) }),
    })),
  };
  return svc;
}

describe('NotificationsService user channel preferences', () => {
  it('defaults to allowing email when the user has no preference', async () => {
    const svc = service({});
    await expect(svc.userAllowsChannel('comp1', USER_ID, 'email', 'approval.overdue')).resolves.toBe(true);
  });

  it('skips an email when the user opted out, but keeps in-app', async () => {
    const svc = service({ emailNotify: false });
    await expect(svc.userAllowsChannel('comp1', USER_ID, 'email', 'approval.overdue')).resolves.toBe(false);
    await expect(svc.userAllowsChannel('comp1', USER_ID, 'in-app', 'approval.overdue')).resolves.toBe(true);
  });

  it('applies each channel independently', async () => {
    const svc = service({ smsNotify: false, whatsappNotify: false, pushNotify: false });
    await expect(svc.userAllowsChannel('comp1', USER_ID, 'sms', 'approval.overdue')).resolves.toBe(false);
    await expect(svc.userAllowsChannel('comp1', USER_ID, 'whatsapp', 'approval.overdue')).resolves.toBe(false);
    await expect(svc.userAllowsChannel('comp1', USER_ID, 'push', 'approval.overdue')).resolves.toBe(false);
    await expect(svc.userAllowsChannel('comp1', USER_ID, 'email', 'approval.overdue')).resolves.toBe(true);
  });

  it('honours the daily digest opt-out only for digest events', async () => {
    const svc = service({ dailyDigest: false });
    await expect(svc.userAllowsChannel('comp1', USER_ID, 'email', 'approval.digest')).resolves.toBe(false);
    await expect(svc.userAllowsChannel('comp1', USER_ID, 'email', 'approval.overdue')).resolves.toBe(true);
  });

  it('does not query the database for non-object ids', async () => {
    const svc = service({ emailNotify: false });
    await expect(svc.userAllowsChannel('comp1', 'synthetic-api-key', 'email', 'approval.overdue')).resolves.toBe(true);
    expect(svc.users.findOne).not.toHaveBeenCalled();
  });
});
