import { ForbiddenException } from '@nestjs/common';
import { PartnerApplicationController } from './partner-application.controller';

const body: any = {
  name: 'Partner Applicant',
  email: 'partner@example.com',
  phone: '+91 98765 43210',
  'cf-turnstile-response': 'turnstile-token',
};

function make() {
  const superadmin = { applyPartner: jest.fn().mockResolvedValue({ success: true }) };
  const turnstile = { verify: jest.fn().mockResolvedValue(undefined) };
  const controller = new PartnerApplicationController(superadmin as any, turnstile as any);
  return { controller, superadmin, turnstile };
}

describe('PartnerApplicationController human verification', () => {
  it('verifies with the partner_apply action before persisting', async () => {
    const { controller, superadmin, turnstile } = make();

    await controller.apply(body, { ip: '5.6.7.8' } as any);

    expect(turnstile.verify).toHaveBeenCalledWith('turnstile-token', 'partner_apply', '5.6.7.8');
    expect(superadmin.applyPartner).toHaveBeenCalledWith(body);
  });

  it('does not persist an application when verification fails', async () => {
    const { controller, superadmin, turnstile } = make();
    turnstile.verify.mockRejectedValue(new ForbiddenException('Human verification failed'));

    await expect(controller.apply(body, { ip: '5.6.7.8' } as any)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(superadmin.applyPartner).not.toHaveBeenCalled();
  });
});
