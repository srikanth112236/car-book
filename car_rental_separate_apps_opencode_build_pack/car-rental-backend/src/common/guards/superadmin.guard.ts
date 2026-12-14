import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../decorators/auth.decorators';
import { isPlatformAccount, isPlatformSuperAdminKind, normalizeRole } from '../auth/roles';

type PlatformAccess = 'tenantAdmin' | 'partner' | 'support' | 'billing';

/**
 * Explicit platform access policy.
 *
 * Never infer access from the URL. The previous implementation used
 * `originalUrl.includes('/tenant-support')`, which allowed a tenant admin to
 * append a query string to an unrelated platform route and pass the guard.
 * This map is keyed by controller + handler and is deny-by-default.
 */
const ACCESS_BY_HANDLER: Record<string, PlatformAccess[]> = {
  // Tenant admins may use their own support and payout surfaces.
  'SuperadminController.getTenantSupportTickets': ['tenantAdmin', 'support'],
  'SuperadminController.createTenantSupportTicket': ['tenantAdmin', 'support'],
  'SuperadminController.getTenantPayoutSettlements': ['tenantAdmin', 'support'],

  // Sales partners operate only partner-scoped endpoints.
  'SuperadminController.getPartnerDashboard': ['partner'],
  'SuperadminController.getPartnerStatementForUser': ['partner'],
  'SuperadminController.submitPartnerKyc': ['partner'],
  'SuperadminController.uploadPartnerKyc': ['partner'],
  'SuperadminController.updatePartnerPayoutMethod': ['partner'],
  'SuperadminController.getPartnerAnalyticsData': ['partner'],
  'SuperadminController.getPartnerPayoutLedger': ['partner'],
  'SuperadminController.requestPartnerPayout': ['partner'],
  'SuperadminController.createTenantByPartner': ['partner'],

  // Support engineers operate the support workspace and audited impersonation.
  'SuperadminController.getSupportTickets': ['tenantAdmin', 'support'],
  'SuperadminController.getSupportTicket360': ['tenantAdmin', 'support'],
  'SuperadminController.createSupportTicket': ['tenantAdmin', 'support'],
  'SuperadminController.updateTicketStatus': ['tenantAdmin', 'support'],
  'SuperadminController.deleteSupportTicket': ['tenantAdmin', 'support'],
  'SuperadminController.addTicketComment': ['tenantAdmin', 'support'],
  'SuperadminController.escalateTicket': ['tenantAdmin', 'support'],
  'SuperadminController.redactSupportTicket': ['support'],
  'SuperadminController.submitTicketCsat': ['tenantAdmin'],
  'SuperadminController.getSupportEngineerWorkspace': ['support'],
  'SuperadminController.getSupportAnalytics': ['support'],
  'SuperadminController.getSupportCsat': ['support'],
  'SuperadminController.runSupportDiagnostics': ['support'],
  'SuperadminController.impersonateTenantAdmin': ['support'],
  'SuperadminController.getDltTemplates': ['support'],
  'SuperadminController.searchKnowledgeBase': ['support'],
  'SuperadminController.listKnowledgeBase': ['support'],
  'SuperadminController.upsertKnowledgeBase': ['support'],

  // Billing managers operate revenue, payouts and roster surfaces only.
  'SuperadminController.getPayoutSettlements': ['billing'],
  'SuperadminController.processVendorSettlement': ['billing'],
  'SuperadminController.getPartnerCommissionsAnalytics': ['billing'],
  'SuperadminController.approvePartnerPayout': ['billing'],
  'SuperadminController.rejectPartnerPayout': ['billing'],
  'SuperadminController.getSubscriptionRoster': ['billing'],
  'SuperadminController.generateSaaSInvoice': ['billing'],
  'SuperadminController.platformBillingInvoices': ['billing'],
  'SuperadminController.platformBillingDunning': ['billing'],
  'SuperadminController.platformBillingChangeOrders': ['billing'],
  'SuperadminController.platformBillingPlans': ['billing'],
  'SuperadminController.platformBillingPayments': ['billing'],
  'SuperadminController.platformTenantInvoice': ['billing'],
  'SuperadminController.platformMarkTenantInvoicePaid': ['billing'],
  'SuperadminController.platformRetryTenantDunning': ['billing'],
  'SuperadminController.platformPreviewTenantPlanChange': ['billing'],
  'SuperadminController.platformCreateTenantChangeOrder': ['billing'],
  'SuperadminController.platformApplyTenantChangeOrder': ['billing'],
  'SuperadminController.issueTenantCreditNote': ['billing'],
};

@Injectable()
export class SuperAdminGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest();
    const user = req.user;

    if (!user) {
      throw new ForbiddenException('Authentication required');
    }

    // Platform SuperAdmin is the only unconditional platform identity.
    if (isPlatformSuperAdminKind(user.role, user.isPlatformSuperAdmin === true)) {
      return true;
    }

    // A real tenant account can never use a platform policy merely because its
    // role label is "Support", "Billing Manager" or "Partner". Platform staff
    // live in the platform workspace; legacy/token-only callers (no companyId)
    // keep the old role-based behaviour for backwards compatibility.
    const platformScoped =
      isPlatformAccount(user.companyId, user.isPlatformSuperAdmin === true) ||
      !user.companyId;

    if (!platformScoped) {
      const controller = context.getClass()?.name ?? '';
      const handler = context.getHandler()?.name ?? '';
      const policy = ACCESS_BY_HANDLER[`${controller}.${handler}`] ?? [];
      const tenantAdminAllowed = policy.includes('tenantAdmin') && user.isTenantAdmin === true;
      if (!tenantAdminAllowed) {
        throw new ForbiddenException('Access denied: Platform SuperAdmin privileges required');
      }
      return true;
    }

    const controller = context.getClass()?.name ?? '';
    const handler = context.getHandler()?.name ?? '';
    const policy = ACCESS_BY_HANDLER[`${controller}.${handler}`] ?? [];

    if (policy.length === 0) {
      throw new ForbiddenException('Access denied: Platform SuperAdmin privileges required');
    }

    const role = normalizeRole(user.role, user.isPlatformSuperAdmin === true);
    const allowed = policy.some((access) => {
      if (access === 'tenantAdmin') return user.isTenantAdmin === true || role === 'TENANT_ADMIN';
      if (access === 'partner') return role === 'SALES_PARTNER';
      if (access === 'support') return role === 'SUPPORT_ENGINEER';
      if (access === 'billing') return role === 'BILLING_MANAGER';
      return false;
    });

    if (!allowed) {
      throw new ForbiddenException('Access denied: Platform SuperAdmin privileges required');
    }

    return true;
  }
}
