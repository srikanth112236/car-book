import { ForbiddenException } from '@nestjs/common';
import { SuperAdminGuard } from './superadmin.guard';

function contextFor(controller: string, handler: string, user: any): any {
  return {
    getHandler: () => ({ name: handler }),
    getClass: () => ({ name: controller }),
    switchToHttp: () => ({
      getRequest: () => ({
        user,
        originalUrl: '/api/v1/superadmin/saas-plans?x=/tenant-support',
        url: '/api/v1/superadmin/saas-plans?x=/tenant-support',
      }),
    }),
  };
}

describe('SuperAdminGuard explicit policy', () => {
  const reflector = { getAllAndOverride: () => false } as any;
  const guard = new SuperAdminGuard(reflector);

  it('denies a tenant admin even when the query string contains a tenant-support path', () => {
    const ctx = contextFor('SaasPlanAdminController', 'createPlan', {
      role: 'TENANT_ADMIN',
      isTenantAdmin: true,
      isPlatformSuperAdmin: false,
    });
    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
  });

  it('allows a tenant admin only on explicit tenant support handlers', () => {
    const tenantAdmin = {
      role: 'TENANT_ADMIN',
      isTenantAdmin: true,
      isPlatformSuperAdmin: false,
    };
    expect(guard.canActivate(contextFor('SuperadminController', 'getTenantSupportTickets', tenantAdmin))).toBe(true);
    expect(guard.canActivate(contextFor('SuperadminController', 'getSupportTickets', tenantAdmin))).toBe(true);
    expect(guard.canActivate(contextFor('SuperadminController', 'getSupportTicket360', tenantAdmin))).toBe(true);
    expect(guard.canActivate(contextFor('SuperadminController', 'submitTicketCsat', tenantAdmin))).toBe(true);
    expect(() => guard.canActivate(contextFor('SuperadminController', 'getAnalytics', tenantAdmin))).toThrow(ForbiddenException);
  });

  it('allows support engineers on support handlers but not plans', () => {
    const user = { role: 'SUPPORT_ENGINEER', isPlatformSuperAdmin: false };
    expect(guard.canActivate(contextFor('SuperadminController', 'getSupportTickets', user))).toBe(true);
    expect(guard.canActivate(contextFor('SuperadminController', 'getSupportTicket360', user))).toBe(true);
    expect(guard.canActivate(contextFor('SuperadminController', 'getSupportCsat', user))).toBe(true);
    expect(guard.canActivate(contextFor('SuperadminController', 'searchKnowledgeBase', user))).toBe(true);
    expect(guard.canActivate(contextFor('SuperadminController', 'listKnowledgeBase', user))).toBe(true);
    expect(guard.canActivate(contextFor('SuperadminController', 'upsertKnowledgeBase', user))).toBe(true);
    expect(guard.canActivate(contextFor('SuperadminController', 'escalateTicket', user))).toBe(true);
    expect(guard.canActivate(contextFor('SuperadminController', 'redactSupportTicket', user))).toBe(true);
    expect(() => guard.canActivate(contextFor('SaasPlanAdminController', 'createPlan', user))).toThrow(ForbiddenException);
  });

  it('allows billing managers on roster/finance handlers only', () => {
    const user = { role: 'BILLING_MANAGER', isPlatformSuperAdmin: false };
    expect(guard.canActivate(contextFor('SuperadminController', 'getSubscriptionRoster', user))).toBe(true);
    expect(guard.canActivate(contextFor('SuperadminController', 'platformBillingInvoices', user))).toBe(true);
    expect(guard.canActivate(contextFor('SuperadminController', 'platformBillingPayments', user))).toBe(true);
    expect(guard.canActivate(contextFor('SuperadminController', 'platformPreviewTenantPlanChange', user))).toBe(true);
    expect(guard.canActivate(contextFor('SuperadminController', 'platformCreateTenantChangeOrder', user))).toBe(true);
    expect(guard.canActivate(contextFor('SuperadminController', 'platformApplyTenantChangeOrder', user))).toBe(true);
    expect(guard.canActivate(contextFor('SuperadminController', 'platformMarkTenantInvoicePaid', user))).toBe(true);
    expect(guard.canActivate(contextFor('SuperadminController', 'issueTenantCreditNote', user))).toBe(true);
    expect(() => guard.canActivate(contextFor('SuperadminController', 'getAnalytics', user))).toThrow(ForbiddenException);
    expect(() => guard.canActivate(contextFor('SuperadminController', 'listTenants', user))).toThrow(ForbiddenException);
    expect(() => guard.canActivate(contextFor('SuperadminController', 'impersonateTenantAdmin', user))).toThrow(ForbiddenException);
  });

  it('allows sales partners on partner self-service handlers only', () => {
    const user = { role: 'SALES_PARTNER', isPlatformSuperAdmin: false };
    expect(guard.canActivate(contextFor('SuperadminController', 'getPartnerDashboard', user))).toBe(true);
    expect(guard.canActivate(contextFor('SuperadminController', 'getPartnerStatementForUser', user))).toBe(true);
    expect(guard.canActivate(contextFor('SuperadminController', 'submitPartnerKyc', user))).toBe(true);
    expect(guard.canActivate(contextFor('SuperadminController', 'uploadPartnerKyc', user))).toBe(true);
    expect(guard.canActivate(contextFor('SuperadminController', 'updatePartnerPayoutMethod', user))).toBe(true);
    expect(guard.canActivate(contextFor('SuperadminController', 'getPartnerPayoutLedger', user))).toBe(true);
    expect(() => guard.canActivate(contextFor('SuperadminController', 'listTenants', user))).toThrow(ForbiddenException);
    expect(() => guard.canActivate(contextFor('SuperadminController', 'updatePartnerCompliance', user))).toThrow(ForbiddenException);
  });

  it('always allows the platform superadmin', () => {
    const user = { role: 'SUPERADMIN', isPlatformSuperAdmin: true };
    expect(guard.canActivate(contextFor('SaasPlanAdminController', 'createPlan', user))).toBe(true);
  });

  it('denies a tenant role named "Billing Manager" on platform billing handlers', () => {
    const fakeBilling = {
      role: 'BILLING_MANAGER',
      companyId: 'comp_acme',
      isTenantAdmin: false,
      isPlatformSuperAdmin: false,
    };
    expect(() =>
      guard.canActivate(contextFor('SuperadminController', 'getSubscriptionRoster', fakeBilling)),
    ).toThrow(ForbiddenException);
    expect(() =>
      guard.canActivate(contextFor('SuperadminController', 'platformBillingInvoices', fakeBilling)),
    ).toThrow(ForbiddenException);
  });

  it('denies a tenant role named "Support" on platform support handlers', () => {
    const fakeSupport = {
      role: 'SUPPORT_ENGINEER',
      companyId: 'comp_acme',
      isTenantAdmin: false,
      isPlatformSuperAdmin: false,
    };
    expect(() =>
      guard.canActivate(contextFor('SuperadminController', 'impersonateTenantAdmin', fakeSupport)),
    ).toThrow(ForbiddenException);
    expect(() =>
      guard.canActivate(contextFor('SuperadminController', 'getTenantSupportTickets', fakeSupport)),
    ).toThrow(ForbiddenException);
  });
});
