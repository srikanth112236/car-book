import { Navigate, createBrowserRouter } from 'react-router-dom';
import { Suspense, lazy, type ReactNode } from 'react';
import { NAV_CHUNKS } from '@/app/nav-chunks';
import { AdminShell } from '@/app/layouts/AdminShell';
import { CustomerLayout } from '@/app/layouts/CustomerLayout';
import { LoginPage } from '@/features/auth/pages/LoginPage';
import { ForgotPasswordPage } from '@/features/auth/pages/ForgotPasswordPage';
import { ResetPasswordPage } from '@/features/auth/pages/ResetPasswordPage';
import { ProfilePage } from '@/features/auth/pages/ProfilePage';
import { ProtectedRoute } from '@/features/auth/components/ProtectedRoute';
import { RequireSuperAdmin } from '@/features/auth/components/RequireSuperAdmin';
import { RequirePermission } from '@/features/rbac/components/RequirePermission';
import { RequireRole } from '@/features/auth/components/RequireRole';
import { ROUTE_PERMISSIONS } from '@/app/route-permissions';
import { StaffListPage } from '@/features/rbac/pages/StaffListPage';
import { RoleListPage } from '@/features/rbac/pages/RoleListPage';
import { RoleEditPage } from '@/features/rbac/pages/RoleEditPage';
import { LeadListPage } from '@/features/leads/pages/LeadListPage';
import { LeadPipelinePage } from '@/features/leads/pages/LeadPipelinePage';
import { AssignLeadsPage } from '@/features/leads/pages/AssignLeadsPage';
import { LeadDetailPage } from '@/features/leads/pages/LeadDetailPage';
import { FollowUpsPage } from '@/features/leads/pages/FollowUpsPage';
import { CustomerListPage } from '@/features/customers/pages/CustomerListPage';
import { CustomerDetailPage } from '@/features/customers/pages/CustomerDetailPage';
import { BookingListPage } from '@/features/bookings/pages/BookingListPage';
import { BookingCreatePage } from '@/features/bookings/pages/BookingCreatePage';
import { BookingDetailPage } from '@/features/bookings/pages/BookingDetailPage';
import { AdminHandoverPage } from '@/features/bookings/pages/AdminHandoverPage';
import { QuoteListPage } from '@/features/bookings/pages/QuoteListPage';
import { QuoteDetailPage } from '@/features/bookings/pages/QuoteDetailPage';
import { QuoteCreatePage } from '@/features/bookings/pages/QuoteCreatePage';
import { CustomerQuoteViewPage } from '@/features/bookings/pages/CustomerQuoteViewPage';
import { PackagesPage } from '@/features/bookings/pages/PackagesPage';
import { BookingCalendarPage } from '@/features/bookings/pages/BookingCalendarPage';
import { AvailabilityPage } from '@/features/bookings/pages/AvailabilityPage';
import { VehiclesPage } from '@/features/fleet/pages/VehiclesPage';
import { VehicleDetailPage } from '@/features/fleet/pages/VehicleDetailPage';
import { CategoriesPage } from '@/features/fleet/pages/CategoriesPage';
import { FeaturesPage } from '@/features/fleet/pages/FeaturesPage';
import { DocumentsPage } from '@/features/fleet/pages/DocumentsPage';
import { DriversPage } from '@/features/drivers/pages/DriversPage';
import { DriverDetailPage } from '@/features/drivers/pages/DriverDetailPage';
import { DispatchBoardPage } from '@/features/operations/pages/DispatchBoardPage';
import { PaymentsPage } from '@/features/finance/pages/PaymentsPage';
import { PaymentDetailPage } from '@/features/finance/pages/PaymentDetailPage';
import { InvoicesPage } from '@/features/finance/pages/InvoicesPage';
import { InvoiceDetailPage } from '@/features/finance/pages/InvoiceDetailPage';
import { DiscountsPage } from '@/features/finance/pages/DiscountsPage';
import { OffersPage } from '@/features/finance/pages/OffersPage';
import { RewardsPage } from '@/features/rewards/pages/RewardsPage';
import { ReferralsPage } from '@/features/rewards/pages/ReferralsPage';
import { ReportsHubPage } from '@/features/reports/pages/ReportsHubPage';
import { ReportDetailPage } from '@/features/reports/pages/ReportDetailPage';
import { CompanySettingsPage } from '@/features/settings/pages/CompanySettingsPage';
import { BranchesPage } from '@/features/settings/pages/BranchesPage';
import { FeatureFlagsPage } from '@/features/settings/pages/FeatureFlagsPage';
import { PortalGuard } from '@/features/customer-portal/components/PortalGuard';
import { PortalLoginPage } from '@/features/customer-portal/pages/PortalLoginPage';
import { PortalDashboardPage } from '@/features/customer-portal/pages/PortalDashboardPage';
import { PortalBookingsPage } from '@/features/customer-portal/pages/PortalBookingsPage';
import { PortalBookingDetailPage } from '@/features/customer-portal/pages/PortalBookingDetailPage';
import { PortalHandoverPage } from '@/features/customer-portal/pages/PortalHandoverPage';
import { PortalInvoicesPage, PortalPaymentsPage } from '@/features/customer-portal/pages/PortalMoneyPages';
import { PortalReferralsPage, PortalRewardsPage } from '@/features/customer-portal/pages/PortalRewardsPages';
import { PortalOffersPage, PortalProfilePage, PortalReviewsPage } from '@/features/customer-portal/pages/PortalMorePages';
import { PortalQuotePage } from '@/features/customer-portal/pages/PortalQuotePage';
import { DashboardPage } from '@/features/dashboard/pages/DashboardPage';
import { CustomerHomePage } from '@/features/customer/pages/CustomerHomePage';
import { NotificationsPage } from '@/features/notifications/pages/NotificationsPage';
import { AiOptimizerPage } from '@/features/operations/AiOptimizerPage';
import { AdminSubscriptionsPage } from '@/features/finance/AdminSubscriptionsPage';
import { AdminContractManager } from '@/features/bookings/AdminContractManager';
import { CustomerSubscriptionPage } from '@/features/customer-portal/CustomerSubscriptionPage';
import { CustomerESignPage } from '@/features/customer-portal/CustomerESignPage';
import { AdminContractsListPage } from '@/features/bookings/pages/AdminContractsListPage';
import { DriverDutyPage } from '@/features/drivers/pages/DriverDutyPage';
import { DriverBookingsPage } from '@/features/drivers/pages/DriverBookingsPage';
import { DriverDispatchPage } from '@/features/drivers/pages/DriverDispatchPage';
import { DriverAvailabilityPage } from '@/features/drivers/pages/DriverAvailabilityPage';
import { PromotionsPage } from '@/features/sales/pages/PromotionsPage';
import { DataExportPage } from '@/features/settings/pages/DataExportPage';
import { DriverTripsHistoryPage } from '@/features/drivers/pages/DriverTripsHistoryPage';
import { PortalContractsPage } from '@/features/customer-portal/pages/PortalContractsPage';
import { AdminFinancePage } from '@/features/finance/pages/AdminFinancePage';
import { RevenueCollectionsPage } from '@/features/finance/pages/RevenueCollectionsPage';
import { DriverPayrollPage } from '@/features/finance/pages/DriverPayrollPage';
import { OperationalExpensesPage } from '@/features/finance/pages/OperationalExpensesPage';
import { PaymentRemindersPage } from '@/features/finance/pages/PaymentRemindersPage';
import { NotFoundPage } from '@/app/pages/NotFoundPage';
import { ForbiddenPage } from '@/app/pages/ForbiddenPage';
import { SalesDashboardPage } from '@/features/sales/pages/SalesDashboardPage';
import { SalesLeadListPage } from '@/features/sales/pages/SalesLeadListPage';
import { SalesPipelinePage } from '@/features/sales/pages/SalesPipelinePage';
import { SalesBookingsPage } from '@/features/sales/pages/SalesBookingsPage';
import { SalesFollowUpsPage } from '@/features/sales/pages/SalesFollowUpsPage';
import { SalesPackagesPage } from '@/features/sales/pages/SalesPackagesPage';
import { SalesVehiclesPage } from '@/features/sales/pages/SalesVehiclesPage';
import { SalesDriversPage } from '@/features/sales/pages/SalesDriversPage';
import { SalesAvailabilityPage } from '@/features/sales/pages/SalesAvailabilityPage';
import { SalesDispatchPage } from '@/features/sales/pages/SalesDispatchPage';
// Phase 5 harden: role chunks load lazily — one bundle per role (see nav-chunks.ts).
const SuperadminDashboardPage = lazy(() =>
  import(/* webpackChunkName: "superadmin-pages" */ '@/features/superadmin/SuperadminDashboardPage').then((m) => ({
    default: m.SuperadminDashboardPage,
  })),
);
const SuperadminTenantsPage = lazy(() =>
  import(/* webpackChunkName: "superadmin-pages" */ '@/features/superadmin/SuperadminTenantsPage').then((m) => ({
    default: m.SuperadminTenantsPage,
  })),
);
const SuperadminPlansPage = lazy(() =>
  import(/* webpackChunkName: "superadmin-pages" */ '@/features/superadmin/SuperadminPlansPage').then((m) => ({
    default: m.SuperadminPlansPage,
  })),
);
const SuperadminSubscriptionRosterPage = lazy(() =>
  import(/* webpackChunkName: "superadmin-pages" */ '@/features/superadmin/SuperadminSubscriptionRosterPage').then((m) => ({
    default: m.SuperadminSubscriptionRosterPage,
  })),
);
const SuperadminBroadcastOffersPage = lazy(() =>
  import(/* webpackChunkName: "superadmin-pages" */ '@/features/superadmin/SuperadminBroadcastOffersPage').then((m) => ({
    default: m.SuperadminBroadcastOffersPage,
  })),
);
const SuperadminBrandingPage = lazy(() =>
  import(/* webpackChunkName: "superadmin-pages" */ '@/features/superadmin/SuperadminBrandingPage').then((m) => ({
    default: m.SuperadminBrandingPage,
  })),
);
const SuperadminAuditLogsPage = lazy(() =>
  import(/* webpackChunkName: "superadmin-pages" */ '@/features/superadmin/SuperadminAuditLogsPage').then((m) => ({
    default: m.SuperadminAuditLogsPage,
  })),
);
const SuperadminSystemHealthPage = lazy(() =>
  import(/* webpackChunkName: "superadmin-pages" */ '@/features/superadmin/SuperadminSystemHealthPage').then((m) => ({
    default: m.SuperadminSystemHealthPage,
  })),
);
const SuperadminTeamPage = lazy(() =>
  import(/* webpackChunkName: "superadmin-pages" */ '@/features/superadmin/SuperadminTeamPage').then((m) => ({
    default: m.SuperadminTeamPage,
  })),
);
const SuperadminPartnerCommissionsPage = lazy(() =>
  import(/* webpackChunkName: "superadmin-pages" */ '@/features/superadmin/SuperadminPartnerCommissionsPage').then((m) => ({
    default: m.SuperadminPartnerCommissionsPage,
  })),
);
const SuperadminSupportTicketsPage = lazy(() =>
  import(/* webpackChunkName: "superadmin-pages" */ '@/features/superadmin/SuperadminSupportTicketsPage').then((m) => ({
    default: m.SuperadminSupportTicketsPage,
  })),
);
const SuperadminEnterpriseContractsPage = lazy(() =>
  import(/* webpackChunkName: "superadmin-pages" */ '@/features/superadmin/SuperadminEnterpriseContractsPage').then((m) => ({
    default: m.SuperadminEnterpriseContractsPage,
  })),
);
const SuperadminPayoutsSettlementsPage = lazy(() =>
  import(/* webpackChunkName: "superadmin-pages" */ '@/features/superadmin/SuperadminPayoutsSettlementsPage').then((m) => ({
    default: m.SuperadminPayoutsSettlementsPage,
  })),
);
const SuperadminDltTemplatesPage = lazy(() =>
  import(/* webpackChunkName: "superadmin-pages" */ '@/features/superadmin/SuperadminDltTemplatesPage').then((m) => ({
    default: m.SuperadminDltTemplatesPage,
  })),
);
const PartnerDashboardPage = lazy(() =>
  import(/* webpackChunkName: "partner-pages" */ '@/features/partner/PartnerDashboardPage').then((m) => ({
    default: m.PartnerDashboardPage,
  })),
);
const PartnerReferralsPage = lazy(() =>
  import(/* webpackChunkName: "partner-pages" */ '@/features/partner/PartnerReferralsPage').then((m) => ({
    default: m.PartnerReferralsPage,
  })),
);
const PartnerTenantsPage = lazy(() =>
  import(/* webpackChunkName: "partner-pages" */ '@/features/partner/PartnerTenantsPage').then((m) => ({
    default: m.PartnerTenantsPage,
  })),
);
const PartnerPayoutsPage = lazy(() =>
  import(/* webpackChunkName: "partner-pages" */ '@/features/partner/PartnerPayoutsPage').then((m) => ({
    default: m.PartnerPayoutsPage,
  })),
);
const PartnerAnalyticsPage = lazy(() =>
  import(/* webpackChunkName: "partner-pages" */ '@/features/partner/PartnerAnalyticsPage').then((m) => ({
    default: m.PartnerAnalyticsPage,
  })),
);
const PartnerRegisterPage = lazy(() =>
  import(/* webpackChunkName: "partner-pages" */ '@/features/partner/PartnerRegisterPage').then((m) => ({
    default: m.PartnerRegisterPage,
  })),
);
const SupportWorkspacePage = lazy(() =>
  import(/* webpackChunkName: "support-pages" */ '@/features/support/SupportWorkspacePage').then((m) => ({
    default: m.SupportWorkspacePage,
  })),
);
const SupportDiagnosticsPage = lazy(() =>
  import(/* webpackChunkName: "support-pages" */ '@/features/support/SupportDiagnosticsPage').then((m) => ({
    default: m.SupportDiagnosticsPage,
  })),
);
const SupportAnalyticsPage = lazy(() =>
  import(/* webpackChunkName: "support-pages" */ '@/features/support/SupportAnalyticsPage').then((m) => ({
    default: m.SupportAnalyticsPage,
  })),
);

void NAV_CHUNKS;

/** Suspense boundary for lazy role-chunk pages. */
function Chunk({ children }: { children: ReactNode }) {
  return <Suspense fallback={<p className="p-6 text-sm text-ink-mute">Loading…</p>}>{children}</Suspense>;
}
import { AdminSaaSBillingPage } from '@/features/admin/AdminSaaSBillingPage';
import { TenantSupportPage } from '@/features/admin/TenantSupportPage';
import { VendorPayoutsPage } from '@/features/admin/VendorPayoutsPage';
import { PlatformOffersPage } from '@/features/admin/PlatformOffersPage';
import { SaasInvoicesPage } from '@/features/admin/SaasInvoicesPage';
import { RegisterPage } from '@/features/auth/pages/RegisterPage';

/**
 * Phase 2 routes: auth + RBAC screens.
 * Domain routes (crm, bookings, fleet, …) land here in later phases.
 */
export const router = createBrowserRouter(
  [
  { path: '/login', element: <LoginPage /> },
  { path: '/register', element: <RegisterPage /> },
  { path: '/forgot-password', element: <ForgotPasswordPage /> },
  { path: '/reset-password', element: <ResetPasswordPage /> },
  { path: '/403', element: <ForbiddenPage /> },
  { path: '/quotes/view/:id', element: <CustomerQuoteViewPage /> },
  {
    path: '/superadmin',
    element: (
      <RequireSuperAdmin>
        <Chunk>
          <AdminShell />
        </Chunk>
      </RequireSuperAdmin>
    ),
    children: [
      { index: true, element: <Navigate to="dashboard" replace /> },
      { path: 'dashboard', element: <SuperadminDashboardPage />, handle: { crumb: 'SuperAdmin Dashboard' } },
      { path: 'tenants', element: <SuperadminTenantsPage />, handle: { crumb: 'Registered Admins' } },
      { path: 'plans', element: <SuperadminPlansPage />, handle: { crumb: 'SaaS Plans & Offers' } },
      { path: 'subscriptions-roster', element: <SuperadminSubscriptionRosterPage />, handle: { crumb: 'Subscription Roster' } },
      { path: 'payouts-settlements', element: <SuperadminPayoutsSettlementsPage />, handle: { crumb: 'Payouts & Vendor Settlements' } },
      { path: 'broadcast-offers', element: <SuperadminBroadcastOffersPage />, handle: { crumb: 'Broadcast Offers & Alerts' } },
      { path: 'branding', element: <SuperadminBrandingPage />, handle: { crumb: 'Platform Branding' } },
      { path: 'audit-logs', element: <SuperadminAuditLogsPage />, handle: { crumb: 'Security Audit Logs' } },
      { path: 'system-health', element: <SuperadminSystemHealthPage />, handle: { crumb: 'System Health' } },
      { path: 'team', element: <SuperadminTeamPage />, handle: { crumb: 'Team Roster' } },
      { path: 'commissions', element: <SuperadminPartnerCommissionsPage />, handle: { crumb: 'Partner Commissions Hub' } },
      { path: 'support-tickets', element: <SuperadminSupportTicketsPage />, handle: { crumb: 'Support Desk Tickets' } },
      { path: 'enterprise-contracts', element: <SuperadminEnterpriseContractsPage />, handle: { crumb: 'Enterprise SLA Contracts' } },
      { path: 'dlt-templates', element: <SuperadminDltTemplatesPage />, handle: { crumb: 'DLT SMS & WhatsApp Templates' } },
    ],
  },
  {
    path: '/admin',
    element: (
      <ProtectedRoute>
        <Chunk>
          <AdminShell />
        </Chunk>
      </ProtectedRoute>
    ),
    children: [
      { index: true, element: <Navigate to="dashboard" replace /> },
      {
        path: 'dashboard',
        element: (
          <RequirePermission permission={ROUTE_PERMISSIONS.dashboard} match="any">
            <DashboardPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Dashboard' },
      },
      {
        path: 'profile',
        element: (
          <RequirePermission permission={ROUTE_PERMISSIONS.profile} match="any">
            <ProfilePage />
          </RequirePermission>
        ),
        handle: { crumb: 'Profile' },
      },
      {
        path: 'team',
        element: (
          <RequirePermission permission="users.view">
            <StaffListPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Team' },
      },
      {
        path: 'roles',
        element: (
          <RequirePermission permission="roles.view">
            <RoleListPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Roles' },
      },
      {
        path: 'roles/:id',
        element: (
          <RequirePermission permission="roles.view">
            <RoleEditPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Role details' },
      },
      {
        path: 'leads',
        element: (
          <RequirePermission permission="leads.view">
            <LeadListPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Leads' },
      },
      {
        path: 'leads/pipeline',
        element: (
          <RequirePermission permission="leads.view">
            <LeadPipelinePage />
          </RequirePermission>
        ),
        handle: { crumb: 'Pipeline' },
      },
      {
        path: 'leads/assign',
        element: (
          <RequirePermission permission="leads.assign">
            <AssignLeadsPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Assign Leads' },
      },
      {
        path: 'leads/:id',
        element: (
          <RequirePermission permission="leads.view">
            <LeadDetailPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Lead details' },
      },
      {
        path: 'followups',
        element: (
          <RequirePermission permission="leads.view">
            <FollowUpsPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Follow-ups' },
      },
      {
        path: 'customers',
        element: (
          <RequirePermission permission="customers.view">
            <CustomerListPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Customers' },
      },
      {
        path: 'customers/:id',
        element: (
          <RequirePermission permission="customers.view">
            <CustomerDetailPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Customer details' },
      },
      {
        path: 'bookings',
        element: (
          <RequirePermission permission="bookings.view">
            <BookingListPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Bookings' },
      },
      {
        path: 'bookings/new',
        element: (
          <RequirePermission permission="bookings.create">
            <BookingCreatePage />
          </RequirePermission>
        ),
        handle: { crumb: 'New booking' },
      },
      {
        path: 'bookings/:id',
        element: (
          <RequirePermission permission="bookings.view">
            <BookingDetailPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Booking details' },
      },
      {
        path: 'handover',
        element: (
          <RequirePermission permission="bookings.view">
            <AdminHandoverPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Vehicle Handover & Inspection' },
      },
      {
        path: 'handover/:id',
        element: (
          <RequirePermission permission="bookings.view">
            <AdminHandoverPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Vehicle Handover Details' },
      },
      {
        path: 'quotes',
        element: (
          <RequirePermission permission="quotes.view">
            <QuoteListPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Quotes' },
      },
      {
        path: 'quotes/new',
        element: (
          <RequirePermission permission="quotes.create">
            <QuoteCreatePage />
          </RequirePermission>
        ),
        handle: { crumb: 'New Quote' },
      },
      {
        path: 'quotes/:id',
        element: (
          <RequirePermission permission="quotes.view">
            <QuoteDetailPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Quote details' },
      },
      {
        path: 'packages',
        element: (
          <RequirePermission permission="quotes.view">
            <PackagesPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Packages' },
      },
      {
        path: 'calendar',
        element: (
          <RequirePermission permission="bookings.view">
            <BookingCalendarPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Schedule' },
      },
      {
        path: 'availability',
        element: (
          <RequirePermission permission="bookings.view">
            <AvailabilityPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Availability' },
      },
      {
        path: 'dispatch',
        element: (
          <RequirePermission permission="bookings.view">
            <DispatchBoardPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Dispatch' },
      },
      {
        path: 'ai-optimizer',
        element: (
          <RequirePermission permission="bookings.view">
            <AiOptimizerPage />
          </RequirePermission>
        ),
        handle: { crumb: 'AI Route & Shift Dispatcher' },
      },
      {
        path: 'vehicles',
        element: (
          <RequirePermission permission="vehicles.view">
            <VehiclesPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Vehicles' },
      },
      {
        path: 'vehicles/:id',
        element: (
          <RequirePermission permission="vehicles.view">
            <VehicleDetailPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Vehicle details' },
      },
      {
        path: 'categories',
        element: (
          <RequirePermission permission="vehicles.view">
            <CategoriesPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Categories' },
      },
      {
        path: 'features',
        element: (
          <RequirePermission permission="vehicles.view">
            <FeaturesPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Features' },
      },
      {
        path: 'documents',
        element: (
          <RequirePermission permission="vehicles.view">
            <DocumentsPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Documents' },
      },
      {
        path: 'drivers',
        element: (
          <RequirePermission permission="drivers.view">
            <DriversPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Drivers' },
      },
      {
        path: 'drivers/:id',
        element: (
          <RequirePermission permission="drivers.view">
            <DriverDetailPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Driver details' },
      },
      {
        path: 'finance',
        element: (
          <RequirePermission permission="payments.view">
            <AdminFinancePage />
          </RequirePermission>
        ),
        handle: { crumb: 'Finance Hub' },
      },
      {
        path: 'finance/revenue',
        element: (
          <RequirePermission permission="payments.view">
            <RevenueCollectionsPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Revenue Collections' },
      },
      {
        path: 'finance/payroll',
        element: (
          <RequirePermission permission="payments.view">
            <DriverPayrollPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Driver & Staff Payroll' },
      },
      {
        path: 'finance/expenses',
        element: (
          <RequirePermission permission="payments.view">
            <OperationalExpensesPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Operational Expenses' },
      },
      {
        path: 'finance/reminders',
        element: (
          <RequirePermission permission="payments.view">
            <PaymentRemindersPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Payment Reminders' },
      },
      {
        path: 'payments',
        element: (
          <RequirePermission permission="payments.view">
            <PaymentsPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Payments' },
      },
      {
        path: 'payments/:id',
        element: (
          <RequirePermission permission="payments.view">
            <PaymentDetailPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Payment details' },
      },
      {
        path: 'invoices',
        element: (
          <RequirePermission permission="invoices.view">
            <InvoicesPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Invoices' },
      },
      {
        path: 'invoices/:id',
        element: (
          <RequirePermission permission="invoices.view">
            <InvoiceDetailPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Invoice' },
      },
      {
        path: 'discounts',
        element: (
          <RequirePermission permission="discounts.manage">
            <DiscountsPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Discounts' },
      },
      {
        path: 'offers',
        element: (
          <RequirePermission permission="offers.manage">
            <OffersPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Offers' },
      },
      {
        path: 'rewards',
        element: (
          <RequirePermission permission="rewards.view">
            <RewardsPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Rewards' },
      },
      {
        path: 'referrals',
        element: (
          <RequirePermission permission="referrals.view">
            <ReferralsPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Referrals' },
      },
      {
        path: 'reports',
        element: (
          <RequirePermission permission="reports.view">
            <ReportsHubPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Reports' },
      },
      {
        path: 'reports/:key',
        element: (
          <RequirePermission permission="reports.view">
            <ReportDetailPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Report' },
      },
      {
        path: 'saas-billing',
        element: <AdminSaaSBillingPage />,
        handle: { crumb: 'SaaS Plan & Billing' },
      },
      {
        path: 'settings',
        element: (
          <RequirePermission permission="settings.manage">
            <CompanySettingsPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Company settings' },
      },
      {
        path: 'branches',
        element: (
          <RequirePermission permission="settings.manage">
            <BranchesPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Branches' },
      },
      {
        path: 'feature-flags',
        element: (
          <RequirePermission permission="settings.manage">
            <FeatureFlagsPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Feature flags' },
      },
      {
        path: 'notifications',
        element: (
          <RequirePermission permission="notifications.view">
            <NotificationsPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Notifications' },
      },
      {
        path: 'ai-optimizer',
        element: (
          <RequirePermission permission="bookings.view">
            <AiOptimizerPage />
          </RequirePermission>
        ),
        handle: { crumb: 'AI Route & Shift Dispatcher' },
      },
      {
        path: 'subscriptions',
        element: (
          <RequirePermission permission="payments.view">
            <AdminSubscriptionsPage initialTab="roster" />
          </RequirePermission>
        ),
        handle: { crumb: 'Car Subscriptions - Roster' },
      },
      {
        path: 'subscriptions/plans',
        element: (
          <RequirePermission permission="payments.view">
            <AdminSubscriptionsPage initialTab="plans" />
          </RequirePermission>
        ),
        handle: { crumb: 'Subscription Plans' },
      },
      {
        path: 'subscriptions/assign',
        element: (
          <RequirePermission permission="payments.view">
            <AdminSubscriptionsPage initialTab="assign" />
          </RequirePermission>
        ),
        handle: { crumb: 'Assign Subscription' },
      },
      {
        path: 'subscriptions/verify',
        element: (
          <RequirePermission permission="payments.view">
            <AdminSubscriptionsPage initialTab="verify" />
          </RequirePermission>
        ),
        handle: { crumb: 'Verify QR & Handover' },
      },
      {
        path: 'contract-manager',
        element: (
          <RequirePermission permission="bookings.view">
            <AdminContractManager />
          </RequirePermission>
        ),
        handle: { crumb: 'Contracts & Inspection' },
      },
      {
        path: 'contracts',
        element: (
          <RequirePermission permission="bookings.view">
            <AdminContractsListPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Digital Rental Contracts' },
      },
      {
        path: 'driver-console',
        element: (
          <RequirePermission permission="drivers.view">
            <DriverDutyPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Driver Console' },
      },
      {
        path: 'fleet',
        element: (
          <RequirePermission permission="vehicles.view">
            <VehiclesPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Hub / Branch Fleet Grid' },
      },
      {
        path: 'payments-ledger',
        element: (
          <RequirePermission permission="payments.view">
            <PaymentsPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Accountant & Staff Payroll Manager' },
      },
      {
        path: 'tenant-support',
        element: (
          <RequirePermission permission={ROUTE_PERMISSIONS.tenantSupport}>
            <TenantSupportPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Support & Help Desk' },
      },
      {
        path: 'vendor-payouts',
        element: (
          <RequirePermission permission={ROUTE_PERMISSIONS.vendorPayouts}>
            <VendorPayoutsPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Vendor Payouts' },
      },
      {
        path: 'platform-offers',
        element: (
          <RequirePermission permission={ROUTE_PERMISSIONS.platformOffers}>
            <PlatformOffersPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Platform Offers' },
      },
      {
        path: 'saas-invoices',
        element: (
          <RequirePermission permission={ROUTE_PERMISSIONS.saasInvoices}>
            <SaasInvoicesPage />
          </RequirePermission>
        ),
        handle: { crumb: 'SaaS Tax Invoices' },
      },
      {
        path: 'promotions',
        element: (
          <RequirePermission permission="discounts.manage">
            <PromotionsPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Promotions & Campaigns' },
      },
      {
        path: 'data-export',
        element: (
          <RequirePermission permission="settings.manage">
            <DataExportPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Export Database' },
      },
    ],
  },
  {
    path: '/sales',
    element: (
      <ProtectedRoute>
        <RequireRole roles={['SALES_EXECUTIVE', 'SALES_REP', 'TENANT_ADMIN', 'SUPERADMIN', 'Admin']}>
          <AdminShell />
        </RequireRole>
      </ProtectedRoute>
    ),
    children: [
      { index: true, element: <Navigate to="dashboard" replace /> },
      { path: 'dashboard', element: <SalesDashboardPage />, handle: { crumb: 'Sales Dashboard' } },
      { path: 'leads', element: <SalesLeadListPage />, handle: { crumb: 'My Assigned Leads' } },
      { path: 'pipeline', element: <SalesPipelinePage />, handle: { crumb: 'Lead Pipeline' } },
      { path: 'bookings', element: <SalesBookingsPage />, handle: { crumb: 'My Converted Bookings' } },
      {
        path: 'quotes',
        element: (
          <RequirePermission permission="quotes.view">
            <QuoteListPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Quotations' },
      },
      {
        path: 'quotes/new',
        element: (
          <RequirePermission permission="quotes.create">
            <QuoteCreatePage />
          </RequirePermission>
        ),
        handle: { crumb: 'New quotation' },
      },
      {
        path: 'quotes/:id',
        element: (
          <RequirePermission permission="quotes.view">
            <QuoteDetailPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Quotation Details' },
      },
      { path: 'followups', element: <SalesFollowUpsPage />, handle: { crumb: 'Follow-ups Desk' } },
      { path: 'packages', element: <SalesPackagesPage />, handle: { crumb: 'Rental Packages' } },
      { path: 'vehicles', element: <SalesVehiclesPage />, handle: { crumb: 'Fleet Inventory' } },
      { path: 'drivers', element: <SalesDriversPage />, handle: { crumb: 'Chauffeur Directory' } },
      { path: 'availability', element: <SalesAvailabilityPage />, handle: { crumb: 'Fleet Availability' } },
      { path: 'dispatch', element: <SalesDispatchPage />, handle: { crumb: 'Live Dispatch' } },
      { path: 'profile', element: <ProfilePage />, handle: { crumb: 'My Profile' } },
    ],
  },
  {
    path: '/partner',
    element: (
      <ProtectedRoute>
        <RequireRole roles="SALES_PARTNER">
          <AdminShell />
        </RequireRole>
      </ProtectedRoute>
    ),
    children: [
      { index: true, element: <Navigate to="dashboard" replace /> },
      { path: 'dashboard', element: <PartnerDashboardPage />, handle: { crumb: 'Partner Dashboard' } },
      { path: 'referrals', element: <PartnerReferralsPage />, handle: { crumb: 'Referral Links & Promos' } },
      { path: 'tenants', element: <PartnerTenantsPage />, handle: { crumb: 'Referred Tenants' } },
      { path: 'payouts', element: <PartnerPayoutsPage />, handle: { crumb: 'Commission Payouts' } },
      { path: 'analytics', element: <PartnerAnalyticsPage />, handle: { crumb: 'Partner Analytics' } },
    ],
  },
  { path: '/partner/register', element: <Chunk><PartnerRegisterPage /></Chunk> },
  {
    path: '/support',
    element: (
      <ProtectedRoute>
        <RequireRole roles="SUPPORT_ENGINEER">
          <Chunk>
            <AdminShell />
          </Chunk>
        </RequireRole>
      </ProtectedRoute>
    ),
    children: [
      { index: true, element: <Navigate to="workspace" replace /> },
      { path: 'workspace', element: <SupportWorkspacePage />, handle: { crumb: 'Support Workspace' } },
      { path: 'diagnostics', element: <SupportDiagnosticsPage />, handle: { crumb: 'System Diagnostics' } },
      { path: 'analytics', element: <SupportAnalyticsPage />, handle: { crumb: 'SLA Analytics' } },
    ],
  },
  {
    path: '/customer',
    element: <CustomerLayout />,
    children: [
      { index: true, element: <CustomerHomePage /> },
      { path: 'login', element: <PortalLoginPage /> },
      { path: 'quote', element: <PortalQuotePage /> },
      { path: 'dashboard', element: <PortalGuard><PortalDashboardPage /></PortalGuard> },
      { path: 'subscriptions', element: <PortalGuard><CustomerSubscriptionPage /></PortalGuard> },
      { path: 'contracts', element: <PortalGuard><PortalContractsPage /></PortalGuard> },
      { path: 'esign/:bookingId', element: <PortalGuard><CustomerESignPage /></PortalGuard> },
      { path: 'bookings', element: <PortalGuard><PortalBookingsPage /></PortalGuard> },
      { path: 'bookings/:id', element: <PortalGuard><PortalBookingDetailPage /></PortalGuard> },
      { path: 'bookings/:id/handover', element: <PortalGuard><PortalHandoverPage /></PortalGuard> },
      { path: 'handover', element: <PortalGuard><PortalHandoverPage /></PortalGuard> },
      { path: 'payments', element: <PortalGuard><PortalPaymentsPage /></PortalGuard> },
      { path: 'invoices', element: <PortalGuard><PortalInvoicesPage /></PortalGuard> },
      { path: 'rewards', element: <PortalGuard><PortalRewardsPage /></PortalGuard> },
      { path: 'referrals', element: <PortalGuard><PortalReferralsPage /></PortalGuard> },
      { path: 'offers', element: <PortalGuard><PortalOffersPage /></PortalGuard> },
      { path: 'reviews', element: <PortalGuard><PortalReviewsPage /></PortalGuard> },
      { path: 'profile', element: <PortalGuard><PortalProfilePage /></PortalGuard> },
    ],
  },
  {
    path: '/driver',
    element: (
      <ProtectedRoute>
        <RequireRole roles={['DRIVER', 'TENANT_ADMIN', 'SUPERADMIN', 'Admin']}>
          <AdminShell />
        </RequireRole>
      </ProtectedRoute>
    ),
    children: [
      { index: true, element: <Navigate to="duty" replace /> },
      { path: 'duty', element: <DriverDutyPage />, handle: { crumb: 'Driver Duty Console' } },
      { path: 'dashboard', element: <DriverDutyPage />, handle: { crumb: 'Driver Dashboard' } },
      { path: 'bookings', element: <DriverBookingsPage />, handle: { crumb: 'My Assigned Bookings' } },
      { path: 'dispatch', element: <DriverDispatchPage />, handle: { crumb: 'Live Dispatch Queue' } },
      { path: 'availability', element: <DriverAvailabilityPage />, handle: { crumb: 'Duty Roster & Fleet Readiness' } },
      { path: 'trips', element: <DriverTripsHistoryPage />, handle: { crumb: 'Trip History Logbook' } },
      { path: 'payroll', element: <DriverPayrollPage />, handle: { crumb: 'Batta & Payroll Ledger' } },
      { path: 'profile', element: <ProfilePage />, handle: { crumb: 'Driver Dossier & Profile' } },
      { path: 'notifications', element: <NotificationsPage />, handle: { crumb: 'Duty Alerts & Notifications' } },
    ],
  },
  { path: '/', element: <Navigate to="/admin" replace /> },
  { path: '*', element: <NotFoundPage /> },
  ],
);
