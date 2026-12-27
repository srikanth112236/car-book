import 'reflect-metadata';
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { evaluateSuperadminCampaignBlast } from './superadmin-notification-ops.controller';

describe('evaluateSuperadminCampaignBlast', () => {
  const sampleRecipients = [
    { userId: 'u_ok', localMinutesOfDay: 12 * 60 },
    { userId: 'u_optout', optedOut: true, localMinutesOfDay: 12 * 60 },
    { userId: 'u_quiet', localMinutesOfDay: 23 * 60 },
    {
      userId: 'u_fatigue',
      ignoredLast7Days: 5,
      dismissedLast7Days: 2,
      localMinutesOfDay: 12 * 60,
    },
  ];

  it('defaults to dryRun=true, sends zero, and reports matched/excluded counts', () => {
    const res = evaluateSuperadminCampaignBlast({
      audience: 'customer',
      title: 'Weekend offer',
      body: 'Save on your next ride',
      deepLink: 'kwiqdo://rewards',
      recipients: sampleRecipients,
    });
    expect(res.dryRun).toBe(true);
    expect(res.sentCount).toBe(0);
    expect(res.matchedCount).toBe(1);
    expect(res.excludedCount).toBe(3);
    expect(res.sample).toEqual([
      {
        userId: 'u_ok',
        title: 'Weekend offer',
        body: 'Save on your next ride',
        deepLink: 'kwiqdo://rewards',
      },
    ]);
  });

  it('blocks live blast (dryRun=false) when PROMO_PUSH_ENABLED=false', () => {
    expect(() =>
      evaluateSuperadminCampaignBlast(
        {
          audience: 'customer',
          title: 'Flash sale',
          body: 'Tap to book',
          dryRun: false,
          recipients: sampleRecipients,
        },
        { PROMO_PUSH_ENABLED: 'false' } as any,
      ),
    ).toThrow(ServiceUnavailableException);
  });

  it('rejects non-kwiqdo deepLink schemes', () => {
    expect(() =>
      evaluateSuperadminCampaignBlast({
        audience: 'captain',
        title: 'Bonus',
        body: 'Drive now',
        deepLink: 'wheelhouse-captain://home',
        recipients: sampleRecipients,
      }),
    ).toThrow(BadRequestException);
  });
});
