import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import {
  EngagementTemplateConfigUpdateDto,
  EngagementMetricsDto,
  InAppNotificationListDto,
  RideEngagementFeedbackRequestDto,
  RideEngagementScheduleRequestDto,
  RideEngagementPointDto,
} from './ride-engagement.dto';
import { RIDE_ROUTES } from './ride-route-manifest';
import { RIDE_DTO_REGISTRY } from './dto-registry';
import { buildRidesOpenApiDocument } from './ride-openapi';

function errorsFor(cls: any, plain: Record<string, unknown>): string[] {
  const instance = plainToInstance(cls, plain);
  return validateSync(instance as object, { whitelist: true, forbidNonWhitelisted: true }).map(
    (error) => error.property,
  );
}

const PICKUP = { lat: 14.011867, lng: 77.602658, label: 'Home' };
const DROP = { lat: 14.0315, lng: 77.6012, label: 'Tech Park' };
const FUTURE = '2026-12-24T03:30:00.000Z';

describe('ride engagement DTOs + OpenAPI (Phase 2)', () => {
  it('validates schedule request (repeatDays, vehicleType, scheduledAt, paymentMode)', () => {
    expect(
      errorsFor(RideEngagementScheduleRequestDto, {
        pickup: PICKUP,
        drop: DROP,
        vehicleType: 'AUTO',
        scheduledAt: FUTURE,
      }),
    ).toEqual([]);
    expect(
      errorsFor(RideEngagementScheduleRequestDto, {
        pickup: PICKUP,
        drop: DROP,
        vehicleType: 'AUTO',
        scheduledAt: FUTURE,
        repeatDays: ['mon', 'tue', 'wed', 'thu', 'fri'],
        paymentMode: 'cash',
      }),
    ).toEqual([]);
    expect(
      errorsFor(RideEngagementScheduleRequestDto, {
        pickup: PICKUP,
        drop: DROP,
        vehicleType: 'AUTO',
        scheduledAt: FUTURE,
        repeatDays: ['mon', 'funday'],
      }),
    ).toContain('repeatDays');
    expect(
      errorsFor(RideEngagementScheduleRequestDto, {
        pickup: PICKUP,
        drop: DROP,
        vehicleType: 'AUTO',
        scheduledAt: FUTURE,
        repeatDays: Array(8).fill('mon'),
      }),
    ).toContain('repeatDays');
    expect(
      errorsFor(RideEngagementScheduleRequestDto, {
        pickup: PICKUP,
        drop: DROP,
        vehicleType: 'AUTO',
        scheduledAt: 'not-a-date',
      }),
    ).toContain('scheduledAt');
    expect(
      errorsFor(RideEngagementScheduleRequestDto, {
        pickup: { lat: 91, lng: 77 },
        drop: DROP,
        vehicleType: 'AUTO',
        scheduledAt: FUTURE,
      }),
    ).toContain('pickup');
    expect(
      errorsFor(RideEngagementScheduleRequestDto, {
        pickup: PICKUP,
        drop: DROP,
        vehicleType: 'AUTO',
        scheduledAt: FUTURE,
        paymentMode: 'card',
      }),
    ).toContain('paymentMode');
    expect(
      errorsFor(RideEngagementScheduleRequestDto, {
        pickup: PICKUP,
        drop: DROP,
        vehicleType: 'AUTO',
        scheduledAt: FUTURE,
        unknown: true,
      }),
    ).toContain('unknown');
    expect(errorsFor(RideEngagementPointDto, { lat: 14, lng: 77, pincode: '500081' })).toEqual([]);
  });

  it('validates feedback, inbox and admin engagement DTOs', () => {
    expect(
      errorsFor(RideEngagementFeedbackRequestDto, {
        templateId: 'commute.morning',
        dedupeKey: 'cust_a:commute.morning:2026-12-23',
        action: 'skipped',
      }),
    ).toEqual([]);
    expect(
      errorsFor(RideEngagementFeedbackRequestDto, {
        templateId: 'commute.morning',
        dedupeKey: 'cust_a:commute.morning:2026-12-23',
        action: 'dismissed',
      }),
    ).toContain('action');
    expect(
      errorsFor(RideEngagementFeedbackRequestDto, {
        templateId: '',
        dedupeKey: 'x',
        action: 'opened',
      }),
    ).toEqual(expect.arrayContaining(['templateId', 'dedupeKey']));

    expect(errorsFor(EngagementTemplateConfigUpdateDto, { enabled: false })).toEqual([]);
    expect(errorsFor(EngagementTemplateConfigUpdateDto, { channelPolicy: 'nope' })).toContain(
      'channelPolicy',
    );
    expect(errorsFor(EngagementTemplateConfigUpdateDto, { enabled: 'false' })).toContain('enabled');

    expect(
      errorsFor(InAppNotificationListDto, {
        items: [
          {
            notificationId: 'n_1',
            title: 'Morning',
            read: false,
          },
        ],
        total: 1,
        page: 1,
        limit: 20,
        unreadCount: 1,
        hasMore: false,
      }),
    ).toEqual([]);
    expect(
      errorsFor(EngagementMetricsDto, {
        inAppCount: 1,
        fcmCount: 1,
        smsCount: 0,
        smsBlockedByPolicyCount: 0,
        prunedTokensCount: 0,
        capHits: 0,
        quietHoursBlocks: 0,
        mutedBlocks: 0,
        dailySendCount: 1,
        byTemplate: [],
        daily: [],
      }),
    ).toEqual([]);
  });

  it('registers new routes/DTOs in the manifest and generated OpenAPI', () => {
    const has = (method: string, routePath: string) =>
      RIDE_ROUTES.some((route) => route.method === method && route.path === routePath);
    expect(has('GET', '/api/v1/portal/rides/last-route')).toBe(true);
    expect(has('POST', '/api/v1/portal/rides/schedule')).toBe(true);
    for (const name of [
      'RideLastRouteResponseDto',
      'RideEngagementScheduleRequestDto',
      'RideScheduleResponseDto',
      'RideEngagementFeedbackRequestDto',
      'InAppNotificationListDto',
      'EngagementMetricsDto',
    ]) {
      expect(RIDE_DTO_REGISTRY[name]).toBeTruthy();
    }
    const doc = buildRidesOpenApiDocument();
    const schedule = doc.paths['/api/v1/portal/rides/schedule'].post as any;
    expect(schedule.requestBody.content['application/json'].schema.$ref).toBe(
      '#/components/schemas/RideEngagementScheduleRequestDto',
    );
    expect(schedule.responses['201'].content['application/json'].schema.$ref).toBe(
      '#/components/schemas/RideScheduleResponseDto',
    );
    const lastRoute = doc.paths['/api/v1/portal/rides/last-route'].get as any;
    expect(lastRoute.responses['200'].content['application/json'].schema.$ref).toBe(
      '#/components/schemas/RideLastRouteResponseDto',
    );
  });
});
