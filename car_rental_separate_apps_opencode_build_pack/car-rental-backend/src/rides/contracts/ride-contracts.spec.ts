import * as fs from 'fs';
import * as path from 'path';
import {
  RIDES_API_VERSION,
  RIDES_HEADERS,
  RIDES_IDEMPOTENCY_KEY_PATTERN,
  RIDES_IDEMPOTENCY_TTL_HOURS,
  RIDE_AUTH_NAMESPACES,
  RIDE_SECURITY_SCHEMES,
} from './ride-contract-headers';
import {
  RIDE_ADMIN_PERMISSIONS,
  RIDE_ACTIVE_ASSIGNMENT_STATUSES,
  RIDE_ASSIGNMENT_RELEASING_STATUSES,
  RIDE_ERROR_CODES,
  RIDE_SETTLEMENT_MODES,
  RIDE_STATUSES,
  RIDE_TERMINAL_STATUSES,
  RIDE_TRANSITIONS,
  RIDE_VEHICLE_CLASSES,
  allowedRideTransitions,
  isActiveRideStatus,
  isRideStatus,
  isValidRideTransition,
} from './ride-domain';
import { RIDE_ROUTES, RIDE_ROUTE_COUNT } from './ride-route-manifest';
import { buildRidesOpenApiDocument } from './ride-openapi';
import {
  RIDE_PRINCIPAL_MATRIX,
  canAccessRideScope,
  expectedRidePermissionForRoute,
  isKnownRideAdminPermission,
  rideRouteScope,
} from '../security/ride-rbac.matrix';

describe('rides API contract manifest (Phase 0 lock)', () => {
  it('locks 139 unique operations with unique method+path pairs', () => {
    expect(RIDE_ROUTE_COUNT).toBe(139);
    expect(RIDE_ROUTES).toHaveLength(139);
    const ids = RIDE_ROUTES.map((r) => r.operationId);
    expect(new Set(ids).size).toBe(ids.length);
    const pairs = RIDE_ROUTES.map((r) => `${r.method} ${r.path}`);
    expect(new Set(pairs).size).toBe(pairs.length);
  });

  it('routes each auth scheme to its own namespace', () => {
    for (const route of RIDE_ROUTES) {
      expect(Object.keys(RIDE_SECURITY_SCHEMES)).toContain(route.auth);
      if (route.auth === 'public') expect(route.path.startsWith(RIDE_AUTH_NAMESPACES.public.replace('*', ''))).toBe(true);
      if (route.auth === 'customerBearer') {
        expect(route.path.startsWith('/api/v1/portal/')).toBe(true);
      }
      if (route.auth === 'riderBearer') expect(route.path.startsWith('/api/v1/rider/rides/')).toBe(true);
      if (route.auth === 'bearerAuth') expect(route.path.startsWith('/api/v1/admin/rides/')).toBe(true);
      if (route.auth === 'webhookSignature') expect(route.path.startsWith('/webhook/rides/')).toBe(true);
      expect(route.successStatus).toBeGreaterThanOrEqual(200);
      expect(route.summary.trim().length).toBeGreaterThan(0);
    }
  });

  it('contains every core local-rides capability route', () => {
    const has = (method: string, routePath: string) =>
      RIDE_ROUTES.some((r) => r.method === method && r.path === routePath);
    const required: Array<[string, string]> = [
      ['POST', '/api/v1/public/rides/serviceability'],
      ['POST', '/api/v1/public/rides/quote'],
      ['GET', '/api/v1/public/rides/track/{token}'],
      ['POST', '/api/v1/portal/rides'],
      ['GET', '/api/v1/portal/rides/last-route'],
      ['POST', '/api/v1/portal/rides/schedule'],
      ['POST', '/api/v1/portal/rides/{id}/cancel'],
      ['POST', '/api/v1/portal/rides/{id}/rate'],
      ['GET', '/api/v1/portal/rides/preferences'],
      ['PATCH', '/api/v1/portal/rides/preferences'],
      ['GET', '/api/v1/portal/rides/{id}/chat'],
      ['POST', '/api/v1/portal/rides/{id}/chat'],
      ['POST', '/api/v1/portal/rides/{id}/call-session'],
      ['POST', '/api/v1/portal/rides/{id}/sos'],
      ['POST', '/api/v1/portal/rides/{id}/payment/order'],
      ['GET', '/api/v1/portal/rides/{id}/payment'],
      ['GET', '/api/v1/portal/rides/{id}/receipt'],
      ['GET', '/api/v1/portal/pass'],
      ['GET', '/api/v1/portal/pass/receipts'],
      ['POST', '/api/v1/portal/pass/subscribe'],
      ['GET', '/api/v1/portal/rewards/discounts'],
      ['GET', '/api/v1/portal/rewards/discounts/history'],
      ['GET', '/api/v1/portal/rewards/referrals'],
      ['POST', '/api/v1/portal/rewards/referrals/apply'],
      ['POST', '/api/v1/portal/rewards/referrals/share'],
      ['GET', '/api/v1/rider/rides/offers'],
      ['POST', '/api/v1/rider/rides/offers/{id}/accept'],
      ['POST', '/api/v1/rider/rides/offers/{id}/decline'],
      ['GET', '/api/v1/rider/rides/active'],
      ['GET', '/api/v1/rider/rides/heatmap'],
      ['GET', '/api/v1/rider/rides/scheduled'],
      ['GET', '/api/v1/rider/rides/shift/suggestions'],
      ['GET', '/api/v1/rider/rides/shift/plan'],
      ['PUT', '/api/v1/rider/rides/shift/plan'],
      ['POST', '/api/v1/rider/rides/{id}/arrived-pickup'],
      ['POST', '/api/v1/rider/rides/{id}/pickup-verify'],
      ['POST', '/api/v1/rider/rides/{id}/arrived-drop'],
      ['POST', '/api/v1/rider/rides/{id}/drop-verify'],
      ['POST', '/api/v1/rider/rides/{id}/payment-mode'],
      ['POST', '/api/v1/rider/rides/{id}/payment-qr'],
      ['POST', '/api/v1/rider/rides/{id}/cash-collected'],
      ['GET', '/api/v1/rider/rides/finance/summary'],
      ['GET', '/api/v1/rider/rides/finance/statement'],
      ['GET', '/api/v1/rider/rides/finance/payouts'],
      ['POST', '/api/v1/rider/rides/finance/payouts/instant'],
      ['POST', '/api/v1/rider/rides/finance/payouts/schedule'],
      ['GET', '/api/v1/rider/rides/ledger'],
      ['GET', '/api/v1/rider/rides/linked-account'],
      ['POST', '/api/v1/rider/rides/linked-account'],
      ['GET', '/api/v1/rider/rides/referrals'],
      ['POST', '/api/v1/rider/rides/referrals/apply'],
      ['POST', '/api/v1/rider/rides/referrals/share'],
      ['GET', '/api/v1/rider/rides/{id}/chat'],
      ['POST', '/api/v1/rider/rides/{id}/chat'],
      ['POST', '/api/v1/rider/rides/{id}/call-session'],
      ['POST', '/api/v1/rider/rides/{id}/sos'],
      ['POST', '/api/v1/rider/rides/{id}/smooth-driver-signals'],
      ['GET', '/api/v1/rider/rides/penalties'],
      ['POST', '/api/v1/rider/rides/penalties/{id}/appeal'],
      ['GET', '/api/v1/admin/rides/zones'],
      ['POST', '/api/v1/admin/rides/zones'],
      ['GET', '/api/v1/admin/rides/rate-cards'],
      ['POST', '/api/v1/admin/rides/rate-cards'],
      ['GET', '/api/v1/admin/rides/live'],
      ['GET', '/api/v1/admin/rides/settlements'],
      ['POST', '/api/v1/admin/rides/settlements/reconcile'],
      ['POST', '/api/v1/admin/rides/settlements/provider-report'],
      ['POST', '/api/v1/admin/rides/settlements/bank-credits'],
      ['GET', '/api/v1/admin/rides/settlements/daily'],
      ['GET', '/api/v1/admin/rides/settlements/daily/exceptions'],
      ['GET', '/api/v1/admin/rides/settlements/daily/csv'],
      ['GET', '/api/v1/admin/rides/settlements/launch-gates'],
      ['GET', '/api/v1/admin/rides/settlements/manual-payout-batches'],
      ['POST', '/api/v1/admin/rides/settlements/manual-payout-batches'],
      ['GET', '/api/v1/admin/rides/riders/{riderId}/compliance'],
      ['PATCH', '/api/v1/admin/rides/riders/{riderId}/compliance'],
      ['POST', '/api/v1/admin/rides/riders/{riderId}/ledger-adjustments'],
      ['GET', '/api/v1/admin/rides/riders/{riderId}/linked-account'],
      ['GET', '/api/v1/admin/rides/penalties'],
      ['POST', '/api/v1/admin/rides/penalties/{id}/resolve'],
      ['GET', '/api/v1/admin/rides/sos'],
      ['PATCH', '/api/v1/admin/rides/sos/{id}'],
      ['POST', '/api/v1/admin/rides/{id}/reassign'],
      ['POST', '/api/v1/admin/rides/{id}/cancel'],
      ['POST', '/webhook/rides/payment'],
      ['POST', '/webhook/rides/settlement'],
    ];
    for (const [method, routePath] of required) {
      expect({ method, routePath, present: has(method, routePath) }).toEqual({
        method,
        routePath,
        present: true,
      });
    }
  });

  it('requires Idempotency-Key on every money/state mutation', () => {
    const mustBeIdempotent = [
      ['POST', '/api/v1/portal/rides'],
      ['POST', '/api/v1/portal/rides/schedule'],
      ['POST', '/api/v1/portal/rides/{id}/cancel'],
      ['POST', '/api/v1/portal/rides/{id}/rate'],
      ['PATCH', '/api/v1/portal/rides/preferences'],
      ['POST', '/api/v1/portal/rides/{id}/chat'],
      ['POST', '/api/v1/portal/rides/{id}/call-session'],
      ['POST', '/api/v1/portal/rides/{id}/sos'],
      ['POST', '/api/v1/portal/rides/{id}/dispute'],
      ['POST', '/api/v1/portal/rides/{id}/share-link'],
      ['POST', '/api/v1/portal/rides/{id}/payment/order'],
      ['POST', '/api/v1/portal/pass/subscribe'],
      ['POST', '/api/v1/portal/pass/cancel'],
      ['POST', '/api/v1/rider/rides/offers/{id}/accept'],
      ['POST', '/api/v1/rider/rides/offers/{id}/decline'],
      ['POST', '/api/v1/rider/rides/{id}/arrived-pickup'],
      ['POST', '/api/v1/rider/rides/{id}/pickup-verify'],
      ['POST', '/api/v1/rider/rides/{id}/arrived-drop'],
      ['POST', '/api/v1/rider/rides/{id}/drop-verify'],
      ['POST', '/api/v1/rider/rides/{id}/payment-mode'],
      ['POST', '/api/v1/rider/rides/{id}/payment-qr'],
      ['POST', '/api/v1/rider/rides/{id}/cash-collected'],
      ['POST', '/api/v1/rider/rides/{id}/cancel'],
      ['POST', '/api/v1/rider/rides/{id}/chat'],
      ['POST', '/api/v1/rider/rides/{id}/call-session'],
      ['POST', '/api/v1/rider/rides/{id}/sos'],
      ['POST', '/api/v1/rider/rides/{id}/smooth-driver-signals'],
      ['POST', '/api/v1/rider/rides/linked-account'],
      ['POST', '/api/v1/rider/rides/finance/payouts/instant'],
      ['POST', '/api/v1/rider/rides/finance/payouts/schedule'],
      ['POST', '/api/v1/portal/rewards/referrals/apply'],
      ['POST', '/api/v1/rider/rides/referrals/apply'],
      ['PUT', '/api/v1/rider/rides/shift/plan'],
      ['POST', '/api/v1/rider/rides/penalties/{id}/appeal'],
      ['POST', '/api/v1/admin/rides/zones'],
      ['PATCH', '/api/v1/admin/rides/zones/{id}'],
      ['POST', '/api/v1/admin/rides/rate-cards'],
      ['PATCH', '/api/v1/admin/rides/rate-cards/{id}'],
      ['POST', '/api/v1/admin/rides/settlements/reconcile'],
      ['POST', '/api/v1/admin/rides/settlements/provider-report'],
      ['POST', '/api/v1/admin/rides/settlements/bank-credits'],
      ['POST', '/api/v1/admin/rides/settlements/manual-payout-batches'],
      ['PATCH', '/api/v1/admin/rides/disputes/{id}'],
      ['PATCH', '/api/v1/admin/rides/riders/{riderId}/compliance'],
      ['POST', '/api/v1/admin/rides/riders/{riderId}/ledger-adjustments'],
      ['POST', '/api/v1/admin/rides/penalties/{id}/resolve'],
      ['PATCH', '/api/v1/admin/rides/sos/{id}'],
      ['POST', '/api/v1/admin/rides/{id}/reassign'],
      ['POST', '/api/v1/admin/rides/{id}/cancel'],
    ];
    for (const [method, routePath] of mustBeIdempotent) {
      const route = RIDE_ROUTES.find((r) => r.method === method && r.path === routePath);
      expect({ method, routePath, idempotency: route?.idempotency }).toEqual({
        method,
        routePath,
        idempotency: 'required',
      });
    }
    // Read-only and public estimate routes must not demand an idempotency key
    for (const readRoute of RIDE_ROUTES.filter((r) => r.method === 'GET')) {
      expect(readRoute.idempotency).not.toBe('required');
    }
  });

  it('locks headers, idempotency TTL and settlement modes', () => {
    expect(RIDES_API_VERSION).toBe('1');
    expect(RIDES_HEADERS.idempotencyKey).toBe('Idempotency-Key');
    expect(RIDES_IDEMPOTENCY_TTL_HOURS).toBe(24);
    expect(RIDES_IDEMPOTENCY_KEY_PATTERN).toBe('^[A-Za-z0-9._:-]{8,128}$');
    expect([...RIDE_SETTLEMENT_MODES]).toEqual(['disabled', 'prepaid_direct', 'route_split', 'route_split_instant']);
  });
});

describe('rides state machine lock', () => {
  it('every status has a transition entry and valid targets', () => {
    expect(Object.keys(RIDE_TRANSITIONS).sort()).toEqual([...RIDE_STATUSES].sort());
    for (const status of RIDE_STATUSES) {
      for (const target of RIDE_TRANSITIONS[status]) {
        expect(isRideStatus(target)).toBe(true);
      }
      expect(isRideStatus(status)).toBe(true);
    }
  });

  it('closed is the only terminal status and no state returns from completed', () => {
    for (const status of RIDE_STATUSES) {
      if (status === 'closed') {
        expect(allowedRideTransitions(status)).toEqual([]);
        expect((RIDE_TERMINAL_STATUSES as readonly string[]).includes(status)).toBe(true);
      } else {
        expect(allowedRideTransitions(status).length).toBeGreaterThan(0);
      }
    }
    for (const target of allowedRideTransitions('completed')) {
      expect(['closed', 'disputed']).toContain(target);
    }
    expect(isValidRideTransition('in_progress', 'payment_pending')).toBe(false);
    expect(isValidRideTransition('arrived_drop', 'payment_pending')).toBe(true);
    expect(isValidRideTransition('payment_pending', 'completed')).toBe(true);
  });

  it('keeps active assignment and releasing statuses consistent', () => {
    for (const status of RIDE_ACTIVE_ASSIGNMENT_STATUSES) {
      expect(isRideStatus(status)).toBe(true);
      expect(isActiveRideStatus(status)).toBe(true);
    }
    expect(isActiveRideStatus('completed')).toBe(false);
    expect(isActiveRideStatus('searching_driver')).toBe(false);
    for (const status of RIDE_ASSIGNMENT_RELEASING_STATUSES) {
      expect(isRideStatus(status)).toBe(true);
      expect(isActiveRideStatus(status)).toBe(false);
    }
  });

  it('reaches every status from the initial statuses (searching_driver, scheduled)', () => {
    const visited = new Set<string>();
    // scheduled is a creation-only initial status (P1.3): rides are created in
    // it and promoted to searching_driver, never transitioned back into it.
    const queue = ['searching_driver', 'scheduled'];
    while (queue.length) {
      const current = queue.shift() as string;
      if (visited.has(current)) continue;
      visited.add(current);
      for (const next of RIDE_TRANSITIONS[current as keyof typeof RIDE_TRANSITIONS] ?? []) {
        if (!visited.has(next)) queue.push(next);
      }
    }
    expect([...visited].sort()).toEqual([...RIDE_STATUSES].sort());
  });
});

describe('rides RBAC matrix lock', () => {
  it('classifies every route scope and maps every admin route to a proposed permission', () => {
    for (const route of RIDE_ROUTES) {
      expect(() => rideRouteScope(route)).not.toThrow();
      if (route.auth === 'bearerAuth') {
        const permission = expectedRidePermissionForRoute(route);
        expect({ path: route.path, mapped: Boolean(permission) }).toEqual({ path: route.path, mapped: true });
        expect(isKnownRideAdminPermission(permission as string)).toBe(true);
        expect((RIDE_ADMIN_PERMISSIONS as readonly string[]).includes(permission as string)).toBe(true);
      } else {
        expect(expectedRidePermissionForRoute(route)).toBeUndefined();
      }
    }
  });

  it('enforces namespace isolation for principals', () => {
    expect(canAccessRideScope('anonymous', 'public')).toBe(true);
    expect(canAccessRideScope('anonymous', 'customerOwn')).toBe(false);
    expect(canAccessRideScope('anonymous', 'admin')).toBe(false);
    expect(canAccessRideScope('customerA', 'customerOwn')).toBe(true);
    expect(canAccessRideScope('customerA', 'riderOwn')).toBe(false);
    expect(canAccessRideScope('customerA', 'admin')).toBe(false);
    expect(canAccessRideScope('riderA', 'riderOwn')).toBe(true);
    expect(canAccessRideScope('riderA', 'customerOwn')).toBe(false);
    expect(canAccessRideScope('riderA', 'admin')).toBe(false);
    expect(canAccessRideScope('tenantAdminA', 'admin')).toBe(true);
    expect(canAccessRideScope('tenantStaffNoOpsA', 'admin')).toBe(false);
    expect(canAccessRideScope('webhookSigner', 'webhook')).toBe(true);
    expect(canAccessRideScope('webhookSigner', 'admin')).toBe(false);
    for (const policy of Object.values(RIDE_PRINCIPAL_MATRIX)) {
      expect(policy.crossTenantAccess).toBe(false);
    }
  });
});

describe('rides error catalogue and OpenAPI contract', () => {
  it('defines HTTP status and message for every locked error code', () => {
    expect(Object.keys(RIDE_ERROR_CODES).length).toBeGreaterThanOrEqual(25);
    for (const [code, entry] of Object.entries(RIDE_ERROR_CODES)) {
      expect(code).toMatch(/^RIDES?_[A-Z0-9_]+$/);
      expect(entry.status).toBeGreaterThanOrEqual(400);
      expect(entry.message.trim().length).toBeGreaterThan(0);
    }
    expect(RIDE_ERROR_CODES.RIDE_OFFER_ALREADY_TAKEN.status).toBe(409);
    expect(RIDE_ERROR_CODES.RIDE_ONLINE_ONLY_POLICY.status).toBe(422);
    expect(RIDE_ERROR_CODES.RIDE_SETTLEMENT_NOT_CONFIGURED.status).toBe(503);
  });

  it('builds an OpenAPI document covering every route, security scheme and paise schema', () => {
    const doc = buildRidesOpenApiDocument();
    expect(RIDE_VEHICLE_CLASSES).toEqual([
      'SCOOTY',
      'BIKE_LITE',
      'BIKE',
      'E_AUTO',
      'AUTO',
      'CAB_ECONOMY',
      'CAB_MINI',
      'CAB_PRIME',
      'CAB_SUV',
    ]);
    const routePaths = new Set(RIDE_ROUTES.map((r) => r.path));
    expect(Object.keys(doc.paths).sort()).toEqual([...routePaths].sort());
    for (const route of RIDE_ROUTES) {
      const op = doc.paths[route.path][route.method.toLowerCase()] as any;
      expect(op).toBeDefined();
      expect(op.operationId).toBe(route.operationId);
      const scheme = RIDE_SECURITY_SCHEMES[route.auth];
      expect(op.security).toEqual(scheme ? [{ [scheme]: [] }] : []);
      if (route.idempotency === 'required') {
        expect(
          op.parameters?.some((p: any) => p.name === RIDES_HEADERS.idempotencyKey && p.in === 'header' && p.required),
        ).toBe(true);
      }
    }
    for (const schemaName of [
      'RideApiError',
      'RideFareBreakdownDto',
      'RideQuoteResponseDto',
      'RideDto',
      'RideOfferDto',
      'RiderFinanceSummaryDto',
      'RiderLedgerEntryDto',
      'RiderLinkedAccountDto',
      'RiderLinkedAccountOnboardDto',
      'RideSettlementTransferDto',
      'RideZoneDto',
      'RideRateCardDto',
    ]) {
      expect(doc.components.schemas[schemaName]).toBeDefined();
    }
    const fareProps = (doc.components.schemas.RideFareBreakdownDto as any).properties;
    for (const [key, value] of Object.entries(fareProps)) {
      if (key.endsWith('Paise')) {
        expect({ key, type: (value as any).type }).toEqual({ key, type: 'integer' });
      }
    }
    // Generated artifact committed with the repo must exist and be in sync.
    const generatedFile = path.resolve(process.cwd(), '..', 'docs', 'rides', 'openapi-rides.json');
    expect(fs.existsSync(generatedFile)).toBe(true);
    const generated = JSON.parse(fs.readFileSync(generatedFile, 'utf8'));
    expect(Object.keys(generated.paths).length).toBe(Object.keys(doc.paths).length);
  });
});
