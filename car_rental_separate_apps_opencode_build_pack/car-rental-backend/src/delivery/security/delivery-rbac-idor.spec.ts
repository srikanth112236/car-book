import 'reflect-metadata';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  RequestMethod,
  UnauthorizedException,
} from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { IS_PUBLIC_KEY, PERMISSIONS_KEY } from '../../common/decorators/auth.decorators';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { DeliveryAdminController } from '../admin/delivery-admin.controller';
import { DeliveryRiderAuthController } from '../auth/delivery-rider-auth.controller';
import { DeliveryBookingController } from '../booking/delivery-booking.controller';
import { DeliveryCustomerController } from '../booking/delivery-customer.controller';
import { CustomerPortalGuard } from '../booking/customer-portal.guard';
import { CustomerAuthController } from '../../auth/customer-auth.controller';
import { DeliveryPublicActionsController } from '../booking/delivery-public-actions.controller';
import {
  DeliveryCodAdminController,
  DeliveryCodPublicController,
  RiderCodController,
} from '../cod/delivery-cod.controller';
import { DELIVERY_ROUTES } from '../contracts/delivery-route-manifest';
import { DeliveryDispatchOpsController } from '../dispatch/delivery-dispatch-ops.controller';
import {
  DeliveryDisputeAdminController,
  DeliveryDisputePublicController,
  RiderDisputeController,
} from '../disputes/delivery-dispute.controller';
import {
  RiderPayoutAdminController,
  RiderPenaltyAdminController,
} from '../finance/rider-finance-admin.controller';
import { RiderFinanceController } from '../finance/rider-finance.controller';
import { RiderRewardsController } from '../rewards/rider-rewards.controller';
import { DeliveryFraudAdminController } from '../fraud/delivery-fraud-admin.controller';
import { DeliveryKycController } from '../kyc/delivery-kyc.controller';
import { DeliveryObservabilityController } from '../observability/delivery-observability.controller';
import { DeliveryGeoController } from '../geo/delivery-geo.controller';
import { DeliveryDeviceController } from '../notifications/delivery-device.controller';
import { RiderNotificationController } from '../notifications/rider-notification.controller';
import {
  DeliveryPolicyAdminController,
  RiderPolicyController,
} from '../policy/delivery-policy.controller';
import {
  DeliveryProofAdminController,
  RiderProofController,
} from '../proof/delivery-proof.controller';
import { DeliveryQuoteController } from '../quotes/delivery-quote.controller';
import { RiderJobFlowController } from '../rider-flow/rider-job-flow.controller';
import { RiderAdminController } from '../riders/rider-admin.controller';
import { RiderArrivalController } from '../riders/rider-arrival.controller';
import { RiderAvailabilityController } from '../riders/rider-availability.controller';
import { RiderBearerGuard } from '../riders/rider-bearer.guard';
import { RiderLocationController } from '../riders/rider-location.controller';
import { RiderProfileController } from '../riders/rider-profile.controller';
import { RiderSafetyController } from '../safety/rider-safety.controller';
import { DeliverySellerController } from '../seller/delivery-seller.controller';
import { DeliveryServiceabilityController } from '../serviceability/delivery-serviceability.controller';
import {
  DeliveryPaymentWebhookController,
  RiderSubscriptionAdminController,
} from '../subscriptions/delivery-webhook.controller';
import { RiderPlanAdminController } from '../subscriptions/rider-plan-admin.controller';
import { RewardProgramAdminController } from '../rewards/reward-program-admin.controller';
import { RiderPlanCatalogController } from '../subscriptions/rider-plan-catalog.controller';
import { RiderSubscriptionController } from '../subscriptions/rider-subscription.controller';
import { DeliveryTrackingService } from '../tracking/delivery-tracking.service';
import { DeliveryTrackingTokenService } from '../tracking/delivery-tracking-token.service';
import { DeliveryTrackingController } from '../tracking/delivery-tracking.controller';
import {
  DELIVERY_PRINCIPAL_MATRIX,
  DELIVERY_RESOURCE_OWNERSHIP,
  canAccessDeliveryScope,
  expectedPermissionForRoute,
  routeScope,
  type DeliveryRouteScope,
} from './delivery-rbac.matrix';

const CONTROLLERS: Array<new (...args: any[]) => any> = [
  DeliveryAdminController,
  CustomerAuthController,
  DeliveryCustomerController,
  DeliveryRiderAuthController,
  DeliveryBookingController,
  DeliveryPublicActionsController,
  RiderCodController,
  DeliveryCodPublicController,
  DeliveryCodAdminController,
  DeliveryDispatchOpsController,
  DeliveryFraudAdminController,
  DeliveryKycController,
  DeliveryObservabilityController,
  DeliveryDisputePublicController,
  RiderDisputeController,
  DeliveryDisputeAdminController,
  RiderPenaltyAdminController,
  RiderPayoutAdminController,
  RiderFinanceController,
  RiderRewardsController,
  DeliveryGeoController,
  DeliveryDeviceController,
  RiderNotificationController,
  RiderPolicyController,
  DeliveryPolicyAdminController,
  RiderProofController,
  DeliveryProofAdminController,
  DeliveryQuoteController,
  RiderJobFlowController,
  RiderAdminController,
  RiderArrivalController,
  RiderAvailabilityController,
  RiderLocationController,
  RiderProfileController,
  RiderSafetyController,
  DeliverySellerController,
  DeliveryServiceabilityController,
  DeliveryPaymentWebhookController,
  RiderSubscriptionAdminController,
  RiderPlanAdminController,
  RiderPlanCatalogController,
  RiderSubscriptionController,
  RewardProgramAdminController,
  DeliveryTrackingController,
];

const METHOD_BY_METADATA: Record<number, string> = {
  [RequestMethod.GET]: 'GET',
  [RequestMethod.POST]: 'POST',
  [RequestMethod.PUT]: 'PUT',
  [RequestMethod.DELETE]: 'DELETE',
  [RequestMethod.PATCH]: 'PATCH',
  [RequestMethod.OPTIONS]: 'OPTIONS',
  [RequestMethod.HEAD]: 'HEAD',
};

/**
 * Manifest routes explicitly documented as later-scope implementation gaps.
 * All previously documented gaps are now implemented (public actions, rider
 * masked chat/call, KYC webhook); any new gap must be listed here and also
 * reflected in the security/inventory assertions below.
 */
const KNOWN_EXTRA_PUBLIC_ROUTES = [
  'GET /api/v1/public/marketplace/geo/pincodes/:pincode',
  'GET /api/v1/public/marketplace/geo/pincodes/meta',
  'GET /api/v1/public/marketplace/geo/pincodes/near',
  // Implemented public customer/rider auth + onboarding helpers (not part of the
  // delivery manifest's Section 11 core routes; still @Public with no guards).
  'GET /api/v1/rider/auth/dev/reset-token',
  'POST /api/v1/portal/auth/otp/check',
  'POST /api/v1/portal/auth/otp/request',
  'POST /api/v1/portal/auth/otp/verify',
  'POST /api/v1/rider/auth/forgot-password',
  'POST /api/v1/rider/auth/login',
  'POST /api/v1/rider/auth/register',
  'POST /api/v1/rider/auth/reset-password',
];

const KNOWN_UNIMPLEMENTED_ROUTES: string[] = [];

interface ImplementedRoute {
  method: string;
  path: string;
  controller: new (...args: any[]) => any;
  handler: string;
  fn: (...args: any[]) => any;
}

function normalizeManifestPath(path: string): string {
  const normalized = String(path).replace(/\{([^}]+)\}/g, ':$1');
  return normalized.length > 1 ? normalized.replace(/\/+$/, '') : normalized;
}

function collectImplementedRoutes(): ImplementedRoute[] {
  const out: ImplementedRoute[] = [];
  for (const ControllerClass of CONTROLLERS) {
    const baseMeta = Reflect.getMetadata(PATH_METADATA, ControllerClass);
    const base = String(typeof baseMeta === 'string' ? baseMeta : baseMeta?.path ?? '')
      .replace(/^\/+|\/+$/g, '');
    const proto = ControllerClass.prototype;
    for (const handler of Object.getOwnPropertyNames(proto)) {
      if (handler === 'constructor') continue;
      const fn = (proto as any)[handler];
      if (typeof fn !== 'function') continue;
      const metadataPath = Reflect.getMetadata(PATH_METADATA, fn);
      const metadataMethod = Reflect.getMetadata(METHOD_METADATA, fn);
      if (metadataPath === undefined || metadataMethod === undefined) continue;
      const method = METHOD_BY_METADATA[metadataMethod] ?? String(metadataMethod);
      const suffix = String(metadataPath).replace(/^\/+|\/+$/g, '');
      const fullPath =
        ControllerClass === DeliveryPaymentWebhookController || ControllerClass === DeliveryKycController
          ? `/${[base, suffix].filter(Boolean).join('/')}`
          : `/api/v1/${[base, suffix].filter(Boolean).join('/')}`;
      out.push({
        method,
        path: fullPath.replace(/\/+$/, '') || '/',
        controller: ControllerClass,
        handler,
        fn,
      });
    }
  }
  return out;
}

function metadataFor(route: ImplementedRoute) {
  const fnPublic = Reflect.getMetadata(IS_PUBLIC_KEY, route.fn) === true;
  const classPublic = Reflect.getMetadata(IS_PUBLIC_KEY, route.controller) === true;
  const methodGuards = (Reflect.getMetadata(GUARDS_METADATA, route.fn) ?? []) as any[];
  const classGuards = (Reflect.getMetadata(GUARDS_METADATA, route.controller) ?? []) as any[];
  const functionPermissions = (Reflect.getMetadata(PERMISSIONS_KEY, route.fn) ?? []) as string[];
  const classPermissions = (Reflect.getMetadata(PERMISSIONS_KEY, route.controller) ?? []) as string[];
  return {
    isPublic: fnPublic || classPublic,
    guards: [...classGuards, ...methodGuards],
    permissions: functionPermissions.length ? functionPermissions : classPermissions,
  };
}

function httpContext(request: any): any {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => () => undefined,
    getClass: () => class TestRoute {},
  };
}

describe('delivery RBAC + tenant isolation + IDOR capability matrix (Chunk 7.3)', () => {
  const implemented = collectImplementedRoutes();
  const implementedByKey = new Map<string, ImplementedRoute[]>();
  for (const route of implemented) {
    const key = `${route.method} ${route.path}`;
    const list = implementedByKey.get(key) ?? [];
    list.push(route);
    implementedByKey.set(key, list);
  }
  const manifestKeys = new Set(
    DELIVERY_ROUTES.map((route) => `${route.method} ${normalizeManifestPath(route.path)}`),
  );

  it('accounts for every manifest route with only the documented later-scope gaps', () => {
    const missing = [...manifestKeys]
      .filter((key) => !implementedByKey.has(key))
      .sort();
    expect(missing).toEqual([...KNOWN_UNIMPLEMENTED_ROUTES].sort());

    const extra = [...implementedByKey.keys()]
      .filter((key) => !manifestKeys.has(key))
      .sort();
    expect(extra).toEqual([...KNOWN_EXTRA_PUBLIC_ROUTES].sort());
    for (const key of extra) {
      const route = implementedByKey.get(key)![0];
      const meta = metadataFor(route);
      expect({ key, isPublic: meta.isPublic, permissions: meta.permissions }).toEqual({
        key,
        isPublic: true,
        permissions: [],
      });
      expect(meta.guards.some((guard) => guard === RiderBearerGuard)).toBe(false);
    }

    for (const [key, routes] of implementedByKey) {
      expect({ key, count: routes.length }).toEqual({ key, count: 1 });
    }
    expect(implemented.length).toBeGreaterThanOrEqual(112);
  });

  it('enforces auth metadata + permissions on every implemented manifest route', () => {
    const violations: string[] = [];
    let checked = 0;
    for (const manifestRoute of DELIVERY_ROUTES) {
      const key = `${manifestRoute.method} ${normalizeManifestPath(manifestRoute.path)}`;
      const route = implementedByKey.get(key)?.[0];
      if (!route) continue;
      checked += 1;
      const meta = metadataFor(route);
      const hasRiderGuard = meta.guards.some(
        (guard) => guard === RiderBearerGuard || guard?.name === 'RiderBearerGuard',
      );
      const expectedPermission = expectedPermissionForRoute(manifestRoute);
      const label = `${key} (${route.controller.name}.${route.handler})`;

      if (manifestRoute.auth === 'public') {
        if (!meta.isPublic) violations.push(`${label}: public route missing @Public`);
        if (hasRiderGuard) violations.push(`${label}: public route must not require RiderBearerGuard`);
        if (meta.permissions.length) violations.push(`${label}: public route carries staff permissions`);
      } else if (manifestRoute.auth === 'customerBearer') {
        const hasCustomerGuard = meta.guards.some(
          (guard) => guard === CustomerPortalGuard || guard?.name === 'CustomerPortalGuard',
        );
        if (!meta.isPublic) violations.push(`${label}: customer route must keep @Public for staff guard bypass`);
        if (!hasCustomerGuard) violations.push(`${label}: customer route missing CustomerPortalGuard`);
        if (hasRiderGuard) violations.push(`${label}: customer route must not use rider guard`);
        if (meta.permissions.length) violations.push(`${label}: customer route carries staff permissions`);
      } else if (manifestRoute.auth === 'riderBearer') {
        if (!meta.isPublic) violations.push(`${label}: rider route must keep @Public for staff guard bypass`);
        if (!hasRiderGuard) violations.push(`${label}: rider route missing RiderBearerGuard`);
        if (meta.permissions.length) violations.push(`${label}: rider route carries staff permissions`);
      } else if (manifestRoute.auth === 'bearerAuth') {
        if (meta.isPublic) violations.push(`${label}: staff route must not be @Public`);
        if (hasRiderGuard) violations.push(`${label}: staff route must not accept rider namespace guard`);
        if (!expectedPermission || !meta.permissions.includes(expectedPermission)) {
          violations.push(`${label}: expected permission ${expectedPermission}`);
        }
        if (expectedPermission === 'settings.manage' && meta.permissions.includes('*')) {
          // '*' is only meaningful on synthetic test users; decorators must declare settings.manage.
        }
      } else if (manifestRoute.auth === 'webhookSignature') {
        if (!meta.isPublic) violations.push(`${label}: webhook route must be @Public (HMAC verified in service)`);
        if (hasRiderGuard) violations.push(`${label}: webhook route must not use rider guard`);
        if (meta.permissions.length) violations.push(`${label}: webhook route carries staff permissions`);
      }
    }
    expect({ checked, violations }).toEqual({ checked, violations: [] });
    expect(checked).toBe(DELIVERY_ROUTES.length - KNOWN_UNIMPLEMENTED_ROUTES.length);
  });

  it('publishes a capability matrix covering every route scope with explicit deny rows', () => {
    expect(Object.keys(DELIVERY_PRINCIPAL_MATRIX)).toEqual(
      expect.arrayContaining([
        'anonymous',
        'customerWithTrackingToken',
        'riderA',
        'riderB',
        'tenantAdminA',
        'tenantStaffNoOpsA',
        'tenantAdminB',
        'vendorA',
        'vendorB',
        'webhookSigner',
      ]),
    );
    for (const policy of Object.values(DELIVERY_PRINCIPAL_MATRIX)) {
      expect(policy.crossTenantAccess).toBe(false);
    }

    const scopes: DeliveryRouteScope[] = ['public', 'customerOwn', 'riderOwn', 'admin', 'seller', 'webhook'];
    const allowedPrincipal: Record<DeliveryRouteScope, keyof typeof DELIVERY_PRINCIPAL_MATRIX> = {
      public: 'anonymous',
      customerOwn: 'customerA',
      riderOwn: 'riderA',
      admin: 'tenantAdminA',
      seller: 'vendorA',
      webhook: 'webhookSigner',
    };
    for (const scope of scopes) {
      expect(canAccessDeliveryScope(allowedPrincipal[scope], scope)).toBe(true);
    }
    expect(canAccessDeliveryScope('anonymous', 'admin')).toBe(false);
    expect(canAccessDeliveryScope('anonymous', 'customerOwn')).toBe(false);
    expect(canAccessDeliveryScope('anonymous', 'riderOwn')).toBe(false);
    expect(canAccessDeliveryScope('anonymous', 'seller')).toBe(false);
    expect(canAccessDeliveryScope('anonymous', 'webhook')).toBe(false);
    expect(canAccessDeliveryScope('customerA', 'admin')).toBe(false);
    expect(canAccessDeliveryScope('customerA', 'riderOwn')).toBe(false);
    expect(canAccessDeliveryScope('tenantStaffNoOpsA', 'admin')).toBe(false);
    expect(canAccessDeliveryScope('tenantAdminA', 'customerOwn')).toBe(false);
    expect(canAccessDeliveryScope('riderA', 'admin')).toBe(false);
    expect(canAccessDeliveryScope('riderA', 'seller')).toBe(false);
    expect(canAccessDeliveryScope('vendorA', 'admin')).toBe(false);
    expect(canAccessDeliveryScope('webhookSigner', 'seller')).toBe(false);

    // Tenant/rider/seller ownership keys never alias across principals.
    expect(new Set([
      DELIVERY_PRINCIPAL_MATRIX.riderA.riderId,
      DELIVERY_PRINCIPAL_MATRIX.riderB.riderId,
    ]).size).toBe(2);
    expect(new Set([
      DELIVERY_PRINCIPAL_MATRIX.tenantAdminA.companyId,
      DELIVERY_PRINCIPAL_MATRIX.tenantAdminB.companyId,
    ]).size).toBe(2);
    expect(new Set([
      DELIVERY_PRINCIPAL_MATRIX.vendorA.sellerId,
      DELIVERY_PRINCIPAL_MATRIX.vendorB.sellerId,
    ]).size).toBe(2);
    expect(DELIVERY_RESOURCE_OWNERSHIP).toEqual({
      adminTenantKey: 'companyId',
      customerOwnership: { companyId: 'companyId', customerId: 'customerId', userId: 'customerUserId' },
      riderOwnership: { companyId: 'companyId', riderId: 'riderId' },
      sellerOwnership: { workspaceCompanyId: 'ownerCompanyId', sellerId: 'sellerId' },
      publicTracking: ['jobId', 'companyId', 'tokenHash', 'expiresAt', 'revokedAt'],
    });

    for (const manifestRoute of DELIVERY_ROUTES) {
      expect(routeScope(manifestRoute)).toBe(
        manifestRoute.auth === 'webhookSignature'
          ? 'webhook'
          : manifestRoute.auth === 'customerBearer'
            ? 'customerOwn'
            : manifestRoute.auth === 'riderBearer'
              ? 'riderOwn'
              : manifestRoute.auth === 'public'
                ? 'public'
                : manifestRoute.path.startsWith('/api/v1/seller/') ||
                    manifestRoute.tag === 'delivery-seller'
                  ? 'seller'
                  : 'admin',
      );
    }
  });

  it('isolates staff and rider token namespaces on guarded routes', async () => {
    const secret = 'rbac-namespace-test-secret';
    const jwt = new JwtService();
    const config = { get: jest.fn(() => secret) } as unknown as ConfigService;
    const staffToken = jwt.sign(
      { sub: 'admin_1', role: 'TENANT_ADMIN', companyId: 'comp_a' },
      { secret },
    );
    const riderToken = jwt.sign(
      { sub: 'rider_user_a', kind: 'rider', role: 'RIDER', riderId: 'rider_a', companyId: 'comp_a' },
      { secret },
    );

    const riderGuard = new RiderBearerGuard(jwt, config);
    await expect(riderGuard.canActivate(httpContext({ headers: {} }))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await expect(
      riderGuard.canActivate(httpContext({ headers: { authorization: `Bearer ${staffToken}` } })),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const riderReq: any = { headers: { authorization: `Bearer ${riderToken}` } };
    await expect(riderGuard.canActivate(httpContext(riderReq))).resolves.toBe(true);
    expect(riderReq.deliveryRider).toMatchObject({
      riderId: 'rider_a',
      companyId: 'comp_a',
    });

    const staffGuard = new JwtAuthGuard(
      { getAllAndOverride: () => false } as any,
      jwt,
      config,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    await expect(
      staffGuard.canActivate(
        httpContext({
          headers: { authorization: `Bearer ${riderToken}`, method: 'GET' },
          method: 'GET',
        }),
      ),
    ).rejects.toMatchObject({ message: 'Rider tokens cannot access staff or customer routes' });
    await expect(
      staffGuard.canActivate(httpContext({ headers: { method: 'GET' }, method: 'GET' })),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('blocks cross-tenant/tampered/revoked public tracking tokens and leaks no raw PII/secrets', async () => {
    const NOW = new Date('2026-12-20T10:00:00.000Z');
    const ENV = {
      NODE_ENV: 'test',
      DELIVERY_TRACKING_SECRET: 'tracking-rbac-secret',
    } as NodeJS.ProcessEnv;
    const tokenService = new DeliveryTrackingTokenService();
    const tokenA = tokenService.issue({
      jobId: 'job_a',
      companyId: 'comp_a',
      now: NOW,
      env: ENV,
      ttlSeconds: 3600,
    });
    const tokenB = tokenService.issue({
      jobId: 'job_b',
      companyId: 'comp_a',
      now: NOW,
      env: ENV,
      ttlSeconds: 3600,
    });
    const tokenCrossTenant = tokenService.issue({
      jobId: 'job_a',
      companyId: 'comp_b',
      now: NOW,
      env: ENV,
      ttlSeconds: 3600,
    });

    const jobs = [
      {
        jobId: 'job_a',
        jobNumber: 'DEL-20261220-A',
        companyId: 'comp_a',
        status: 'in_transit',
        pickup: { locality: 'Indiranagar', city: 'Bengaluru', line1: '12 secret lane', pincode: '560038' },
        drop: { locality: 'Koramangala', city: 'Bengaluru', line1: '99 hidden street', pincode: '560034' },
        customerContact: { name: 'Asha', phone: '9876543210' },
        assignment: {
          leaseToken: 'lease_secret_token',
          riderId: 'rider_a',
          rider: {
            name: 'Ravi',
            phone: '9123456780',
            phoneMasked: '91******80',
            vehicleClass: '2W',
            vehicleNumberMasked: 'KA**AB1234',
          },
        },
        pricingSnapshot: { total: 139.24 },
        timeline: [{ status: 'picked_up', at: new Date(NOW.getTime() - 60_000) }],
        tracking: {
          tokenHash: tokenA.tokenHash,
          expiresAt: tokenA.expiresAt,
          revokedAt: null,
        },
      },
      {
        jobId: 'job_b',
        jobNumber: 'DEL-20261220-B',
        companyId: 'comp_a',
        status: 'booked',
        pickup: { locality: 'Whitefield', city: 'Bengaluru' },
        drop: { locality: 'Marathahalli', city: 'Bengaluru' },
        pricingSnapshot: { total: 99 },
        tracking: {
          tokenHash: tokenB.tokenHash,
          expiresAt: tokenB.expiresAt,
          revokedAt: null,
        },
      },
    ];
    const model: any = {
      findOne: jest.fn((filter: Record<string, any>) => ({
        lean: async () => {
          const row = jobs.find(
            (job) =>
              String(job.companyId) === String(filter.companyId) &&
              String(job.jobId) === String(filter.jobId),
          );
          return row ? { ...row } : null;
        },
      })),
    };
    const tracking = new DeliveryTrackingService(model);

    const tracked = await tracking.getTracking(tokenA.token, { now: NOW, env: ENV });
    expect(tracked).toMatchObject({
      jobId: 'job_a',
      jobNumber: 'DEL-20261220-A',
      status: 'in_transit',
      pickupArea: 'Indiranagar, Bengaluru',
      dropArea: 'Koramangala, Bengaluru',
      total: 139.24,
      rider: {
        name: 'Ravi',
        phoneMasked: '91******80',
        vehicleNumberMasked: 'KA**AB1234',
      },
    });
    const serialized = JSON.stringify(tracked);
    expect(serialized).not.toContain('9876543210');
    expect(serialized).not.toContain('9123456780');
    expect(serialized).not.toContain('lease_secret_token');
    expect(serialized).not.toContain('12 secret lane');
    expect(serialized).not.toContain('99 hidden street');
    expect(serialized).not.toContain('tracking-rbac-secret');

    // Same jobId in another tenant cannot resolve (tenant filter in lookup).
    await expect(
      tracking.getTracking(tokenCrossTenant.token, { now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(NotFoundException);

    // Tampered token fails signature verification.
    const tampered = `${tokenA.token.slice(0, -2)}${tokenA.token.endsWith('AA') ? 'BB' : 'AA'}`;
    await expect(tracking.getTracking(tampered, { now: NOW, env: ENV })).rejects.toBeInstanceOf(
      BadRequestException,
    );

    // Token for job_b cannot be replayed against job_a (job id is signed).
    await expect(tracking.getTracking(tokenB.token, { now: NOW, env: ENV })).resolves.toMatchObject({
      jobId: 'job_b',
    });

    // Revoked or rotated token fails even with a valid signature.
    const original = { ...jobs[0].tracking };
    jobs[0].tracking = { ...original, revokedAt: NOW };
    await expect(tracking.getTracking(tokenA.token, { now: NOW, env: ENV })).rejects.toThrow(/revoked/i);
    jobs[0].tracking = { ...original, tokenHash: tokenB.tokenHash };
    await expect(tracking.getTracking(tokenA.token, { now: NOW, env: ENV })).rejects.toThrow(
      /no longer valid/i,
    );

    // No implicit raw-token leakage in errors or lookup calls.
    expect(JSON.stringify(model.findOne.mock.calls)).not.toContain(tokenA.token);
  });
});
