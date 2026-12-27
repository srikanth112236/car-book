import { Navigate, createBrowserRouter } from 'react-router-dom';
import { Suspense, lazy, type ReactNode } from 'react';
import { NAV_CHUNKS } from '@/app/nav-chunks';
import { AdminShell } from '@/app/layouts/AdminShell';
import { CustomerLayout } from '@/app/layouts/CustomerLayout';
import { DriverShell } from '@/app/layouts/DriverShell';
const LoginPage = lazy(() => import('@/features/auth/pages/LoginPage').then((m) => ({ default: m.LoginPage })));
const ForgotPasswordPage = lazy(() => import('@/features/auth/pages/ForgotPasswordPage').then((m) => ({ default: m.ForgotPasswordPage })));
const ResetPasswordPage = lazy(() => import('@/features/auth/pages/ResetPasswordPage').then((m) => ({ default: m.ResetPasswordPage })));
const AcceptInvitePage = lazy(() => import('@/features/auth/pages/AcceptInvitePage').then((m) => ({ default: m.AcceptInvitePage })));
const VerifyEmailPage = lazy(() => import('@/features/auth/pages/VerifyEmailPage').then((m) => ({ default: m.VerifyEmailPage })));
const ProfilePage = lazy(() => import('@/features/auth/pages/ProfilePage').then((m) => ({ default: m.ProfilePage })));
import { ProtectedRoute } from '@/features/auth/components/ProtectedRoute';
import { AdminPortalGuard } from '@/features/auth/components/AdminPortalGuard';
import { RequireSuperAdmin } from '@/features/auth/components/RequireSuperAdmin';
import { RequirePermission } from '@/features/rbac/components/RequirePermission';
import { RequireRole } from '@/features/auth/components/RequireRole';
import { ROUTE_PERMISSIONS } from '@/app/route-permissions';
const StaffListPage = lazy(() => import('@/features/rbac/pages/StaffListPage').then((m) => ({ default: m.StaffListPage })));
const RoleListPage = lazy(() => import('@/features/rbac/pages/RoleListPage').then((m) => ({ default: m.RoleListPage })));
const RoleEditPage = lazy(() => import('@/features/rbac/pages/RoleEditPage').then((m) => ({ default: m.RoleEditPage })));
const LeadListPage = lazy(() => import('@/features/leads/pages/LeadListPage').then((m) => ({ default: m.LeadListPage })));
const LeadPipelinePage = lazy(() => import('@/features/leads/pages/LeadPipelinePage').then((m) => ({ default: m.LeadPipelinePage })));
const AssignLeadsPage = lazy(() => import('@/features/leads/pages/AssignLeadsPage').then((m) => ({ default: m.AssignLeadsPage })));
const LeadDetailPage = lazy(() => import('@/features/leads/pages/LeadDetailPage').then((m) => ({ default: m.LeadDetailPage })));
const FollowUpsPage = lazy(() => import('@/features/leads/pages/FollowUpsPage').then((m) => ({ default: m.FollowUpsPage })));
const CustomerListPage = lazy(() => import('@/features/customers/pages/CustomerListPage').then((m) => ({ default: m.CustomerListPage })));
const CustomerSuccessPage = lazy(() => import('@/features/customers/pages/CustomerSuccessPage').then((m) => ({ default: m.CustomerSuccessPage })));
const ReviewModerationPage = lazy(() => import('@/features/customers/pages/ReviewModerationPage').then((m) => ({ default: m.ReviewModerationPage })));
const CustomerDetailPage = lazy(() => import('@/features/customers/pages/CustomerDetailPage').then((m) => ({ default: m.CustomerDetailPage })));
const BookingListPage = lazy(() => import('@/features/bookings/pages/BookingListPage').then((m) => ({ default: m.BookingListPage })));
const BookingCreatePage = lazy(() => import('@/features/bookings/pages/BookingCreatePage').then((m) => ({ default: m.BookingCreatePage })));
const BookingAutomationPage = lazy(() => import('@/features/bookings/pages/BookingAutomationPage').then((m) => ({ default: m.BookingAutomationPage })));
const StaffRouteRosterPage = lazy(() => import('@/features/bookings/pages/StaffRouteRosterPage').then((m) => ({ default: m.StaffRouteRosterPage })));
const AllocationsPage = lazy(() => import('@/features/bookings/pages/AllocationsPage').then((m) => ({ default: m.AllocationsPage })));
const BookingDetailPage = lazy(() => import('@/features/bookings/pages/BookingDetailPage').then((m) => ({ default: m.BookingDetailPage })));
const AdminHandoverPage = lazy(() => import('@/features/bookings/pages/AdminHandoverPage').then((m) => ({ default: m.AdminHandoverPage })));
const OfflineQueuePage = lazy(() => import('@/features/bookings/pages/OfflineQueuePage').then((m) => ({ default: m.OfflineQueuePage })));
const QuoteListPage = lazy(() => import('@/features/bookings/pages/QuoteListPage').then((m) => ({ default: m.QuoteListPage })));
const QuoteDetailPage = lazy(() => import('@/features/bookings/pages/QuoteDetailPage').then((m) => ({ default: m.QuoteDetailPage })));
const QuoteCreatePage = lazy(() => import('@/features/bookings/pages/QuoteCreatePage').then((m) => ({ default: m.QuoteCreatePage })));
const CustomerQuoteViewPage = lazy(() => import('@/features/bookings/pages/CustomerQuoteViewPage').then((m) => ({ default: m.CustomerQuoteViewPage })));
const PackagesPage = lazy(() => import('@/features/bookings/pages/PackagesPage').then((m) => ({ default: m.PackagesPage })));
const BookingCalendarPage = lazy(() => import('@/features/bookings/pages/BookingCalendarPage').then((m) => ({ default: m.BookingCalendarPage })));
const AvailabilityPage = lazy(() => import('@/features/bookings/pages/AvailabilityPage').then((m) => ({ default: m.AvailabilityPage })));
const VehiclesPage = lazy(() => import('@/features/fleet/pages/VehiclesPage').then((m) => ({ default: m.VehiclesPage })));
const VehicleDetailPage = lazy(() => import('@/features/fleet/pages/VehicleDetailPage').then((m) => ({ default: m.VehicleDetailPage })));
const AssetClassesPage = lazy(() => import('@/features/fleet/pages/AssetClassesPage').then((m) => ({ default: m.AssetClassesPage })));
const AssetClassDetailPage = lazy(() => import('@/features/fleet/pages/AssetClassesPage').then((m) => ({ default: m.AssetClassDetailPage })));
const TelematicsPage = lazy(() => import('@/features/fleet/pages/TelematicsPage').then((m) => ({ default: m.TelematicsPage })));
const CategoriesPage = lazy(() => import('@/features/fleet/pages/CategoriesPage').then((m) => ({ default: m.CategoriesPage })));
const RateCardsPage = lazy(() => import('@/features/fleet/pages/RateCardsPage').then((m) => ({ default: m.RateCardsPage })));
const ProjectSitesPage = lazy(() => import('@/features/fleet/pages/ProjectSitesPage').then((m) => ({ default: m.ProjectSitesPage })));
const FleetOpsPage = lazy(() => import('@/features/fleet/pages/FleetOpsPage').then((m) => ({ default: m.FleetOpsPage })));
const ComplianceCenterPage = lazy(() => import('@/features/fleet/pages/ComplianceCenterPage').then((m) => ({ default: m.ComplianceCenterPage })));
const FeaturesPage = lazy(() => import('@/features/fleet/pages/FeaturesPage').then((m) => ({ default: m.FeaturesPage })));
const DocumentsPage = lazy(() => import('@/features/fleet/pages/DocumentsPage').then((m) => ({ default: m.DocumentsPage })));
const DriversPage = lazy(() => import('@/features/drivers/pages/DriversPage').then((m) => ({ default: m.DriversPage })));
const DriverDetailPage = lazy(() => import('@/features/drivers/pages/DriverDetailPage').then((m) => ({ default: m.DriverDetailPage })));
const DispatchBoardPage = lazy(() => import('@/features/operations/pages/DispatchBoardPage').then((m) => ({ default: m.DispatchBoardPage })));
const RelayDispatchPage = lazy(() => import('@/features/relay/pages/RelayDispatchPage').then((m) => ({ default: m.RelayDispatchPage })));
const DeliveryLiveOpsPage = lazy(() =>
  import('@/features/delivery-admin/pages/DeliveryLiveOpsPage').then((m) => ({
    default: m.DeliveryLiveOpsPage,
  })),
);
const RidesLiveOpsPage = lazy(() =>
  import('@/features/rides-admin/pages/RidesLiveOpsPage').then((m) => ({
    default: m.RidesLiveOpsPage,
  })),
);
const RidesSettlementsPage = lazy(() =>
  import('@/features/rides-admin/pages/RidesSettlementsPage').then((m) => ({
    default: m.RidesSettlementsPage,
  })),
);
const RidesLaunchPage = lazy(() =>
  import('@/features/rides-admin/pages/RidesLaunchPage').then((m) => ({
    default: m.RidesLaunchPage,
  })),
);
const RidesZonesPage = lazy(() =>
  import('@/features/rides-admin/pages/RidesZonesPage').then((m) => ({
    default: m.RidesZonesPage,
  })),
);
const RidesRateCardsPage = lazy(() =>
  import('@/features/rides-admin/pages/RidesRateCardsPage').then((m) => ({
    default: m.RidesRateCardsPage,
  })),
);
const RidesPassConfigPage = lazy(() =>
  import('@/features/rides-admin/pages/RidesPassConfigPage').then((m) => ({
    default: m.RidesPassConfigPage,
  })),
);
const RidesSupportPage = lazy(() =>
  import('@/features/rides-admin/pages/RidesSupportPage').then((m) => ({
    default: m.RidesSupportPage,
  })),
);
const RidesEngagementPage = lazy(() =>
  import('@/features/rides-admin/pages/RidesEngagementPage').then((m) => ({
    default: m.RidesEngagementPage,
  })),
);
const DeliveryObservabilityPage = lazy(() =>
  import('@/features/delivery-admin/pages/DeliveryObservabilityPage').then((m) => ({
    default: m.DeliveryObservabilityPage,
  })),
);
const RiderDirectoryPage = lazy(() =>
  import('@/features/delivery-admin/pages/RiderDirectoryPage').then((m) => ({
    default: m.RiderDirectoryPage,
  })),
);
const RiderPlansAdminPage = lazy(() =>
  import('@/features/delivery-admin/pages/RiderPlansAdminPage').then((m) => ({
    default: m.RiderPlansAdminPage,
  })),
);
const RiderPayoutsAdminPage = lazy(() =>
  import('@/features/delivery-admin/pages/RiderPayoutsAdminPage').then((m) => ({
    default: m.RiderPayoutsAdminPage,
  })),
);
const PaymentsPage = lazy(() => import('@/features/finance/pages/PaymentsPage').then((m) => ({ default: m.PaymentsPage })));
const ReconciliationPage = lazy(() => import('@/features/finance/pages/ReconciliationPage').then((m) => ({ default: m.ReconciliationPage })));
const GstReconciliationPage = lazy(() => import('@/features/finance/pages/GstReconciliationPage').then((m) => ({ default: m.GstReconciliationPage })));
const PaymentDetailPage = lazy(() => import('@/features/finance/pages/PaymentDetailPage').then((m) => ({ default: m.PaymentDetailPage })));
const InvoicesPage = lazy(() => import('@/features/finance/pages/InvoicesPage').then((m) => ({ default: m.InvoicesPage })));
const CorporateBillingPage = lazy(() => import('@/features/finance/pages/CorporateBillingPage').then((m) => ({ default: m.CorporateBillingPage })));
const InvoiceDetailPage = lazy(() => import('@/features/finance/pages/InvoiceDetailPage').then((m) => ({ default: m.InvoiceDetailPage })));
const DiscountsPage = lazy(() => import('@/features/finance/pages/DiscountsPage').then((m) => ({ default: m.DiscountsPage })));
const OffersPage = lazy(() => import('@/features/finance/pages/OffersPage').then((m) => ({ default: m.OffersPage })));
const RewardsPage = lazy(() => import('@/features/rewards/pages/RewardsPage').then((m) => ({ default: m.RewardsPage })));
const ReferralsPage = lazy(() => import('@/features/rewards/pages/ReferralsPage').then((m) => ({ default: m.ReferralsPage })));
const RewardProgramsAdminPage = lazy(() =>
  import('@/features/reward-programs/pages/RewardProgramsAdminPage').then((m) => ({
    default: m.RewardProgramsAdminPage,
  })),
);
const RewardProgramEditorPage = lazy(() =>
  import('@/features/reward-programs/pages/RewardProgramEditorPage').then((m) => ({
    default: m.RewardProgramEditorPage,
  })),
);
const RewardGrantsBudgetPage = lazy(() =>
  import('@/features/reward-programs/pages/RewardGrantsBudgetPage').then((m) => ({
    default: m.RewardGrantsBudgetPage,
  })),
);
const ReportsHubPage = lazy(() => import('@/features/reports/pages/ReportsHubPage').then((m) => ({ default: m.ReportsHubPage })));
const ReportDetailPage = lazy(() => import('@/features/reports/pages/ReportDetailPage').then((m) => ({ default: m.ReportDetailPage })));
const ConsolidatedDashboardPage = lazy(() => import('@/features/reports/pages/ConsolidatedDashboardPage').then((m) => ({ default: m.ConsolidatedDashboardPage })));
const Reports360Page = lazy(() => import('@/features/reports/pages/Reports360Page').then((m) => ({ default: m.Reports360Page })));
const CompanySettingsPage = lazy(() => import('@/features/settings/pages/CompanySettingsPage').then((m) => ({ default: m.CompanySettingsPage })));
const ServiceCataloguePage = lazy(() => import('@/features/catalog/pages/ServiceCataloguePage').then((m) => ({ default: m.ServiceCataloguePage })));
const BranchesPage = lazy(() => import('@/features/settings/pages/BranchesPage').then((m) => ({ default: m.BranchesPage })));
const FeatureFlagsPage = lazy(() => import('@/features/settings/pages/FeatureFlagsPage').then((m) => ({ default: m.FeatureFlagsPage })));
const ApprovalsPage = lazy(() => import('@/features/settings/pages/ApprovalsPage').then((m) => ({ default: m.ApprovalsPage })));
const AccountConsolePage = lazy(() => import('@/features/settings/pages/AccountConsolePage').then((m) => ({ default: m.AccountConsolePage })));
const OutboxPage = lazy(() => import('@/features/settings/pages/OutboxPage').then((m) => ({ default: m.OutboxPage })));
const PrivacyRequestsPage = lazy(() => import('@/features/settings/pages/PrivacyRequestsPage').then((m) => ({ default: m.PrivacyRequestsPage })));
const AdminMessagingPage = lazy(() => import('@/features/settings/pages/AdminMessagingPage').then((m) => ({ default: m.AdminMessagingPage })));
const AdminMetaPage = lazy(() => import('@/features/settings/pages/AdminMetaPage').then((m) => ({ default: m.AdminMetaPage })));
const TenantControlCenterPage = lazy(() => import('@/features/settings/pages/TenantControlCenterPage').then((m) => ({ default: m.TenantControlCenterPage })));
const TenantEntitlementsPage = lazy(() => import('@/features/settings/pages/TenantEntitlementsPage').then((m) => ({ default: m.TenantEntitlementsPage })));
const TenantIntegrationsPage = lazy(() => import('@/features/settings/pages/TenantIntegrationsPage').then((m) => ({ default: m.TenantIntegrationsPage })));
const TenantAuditLogsPage = lazy(() => import('@/features/settings/pages/TenantAuditLogsPage').then((m) => ({ default: m.TenantAuditLogsPage })));
const PilotUatPage = lazy(() => import('@/features/pilot-uat/pages/PilotUatPage').then((m) => ({ default: m.PilotUatPage })));
import { PortalGuard } from '@/features/customer-portal/components/PortalGuard';
const PortalLoginPage = lazy(() => import('@/features/customer-portal/pages/PortalLoginPage').then((m) => ({ default: m.PortalLoginPage })));
const PortalRegisterPage = lazy(() => import('@/features/customer-portal/pages/CustomerRegisterPage').then((m) => ({ default: m.CustomerRegisterPage })));
const PortalDeliveriesPage = lazy(() => import('@/features/customer-portal/pages/PortalDeliveriesPage').then((m) => ({ default: m.PortalDeliveriesPage })));
const PortalDashboardPage = lazy(() => import('@/features/customer-portal/pages/PortalDashboardPage').then((m) => ({ default: m.PortalDashboardPage })));
const PortalBookingsPage = lazy(() => import('@/features/customer-portal/pages/PortalBookingsPage').then((m) => ({ default: m.PortalBookingsPage })));
const PortalMarketplacePage = lazy(() => import('@/features/customer-portal/pages/PortalMarketplacePage').then((m) => ({ default: m.PortalMarketplacePage })));
const PortalMarketplaceBookingPage = lazy(() =>
  import('@/features/customer-portal/pages/PortalMarketplaceBookingPage').then((m) => ({ default: m.PortalMarketplaceBookingPage })),
);
const PortalMarketplaceAnalyticsPage = lazy(() =>
  import('@/features/customer-portal/pages/PortalMarketplaceAnalyticsPage').then((m) => ({ default: m.PortalMarketplaceAnalyticsPage })),
);
const PortalSavedSearchesPage = lazy(() =>
  import('@/features/customer-portal/pages/PortalSavedSearchesPage').then((m) => ({ default: m.PortalSavedSearchesPage })),
);
const PortalBookingDetailPage = lazy(() => import('@/features/customer-portal/pages/PortalBookingDetailPage').then((m) => ({ default: m.PortalBookingDetailPage })));
const PortalHandoverPage = lazy(() => import('@/features/customer-portal/pages/PortalHandoverPage').then((m) => ({ default: m.PortalHandoverPage })));
const PortalInvoicesPage = lazy(() => import('@/features/customer-portal/pages/PortalMoneyPages').then((m) => ({ default: m.PortalInvoicesPage })));
const PortalPaymentsPage = lazy(() => import('@/features/customer-portal/pages/PortalMoneyPages').then((m) => ({ default: m.PortalPaymentsPage })));
const PortalReferralsPage = lazy(() => import('@/features/customer-portal/pages/PortalRewardsPages').then((m) => ({ default: m.PortalReferralsPage })));
const PortalRewardsPage = lazy(() => import('@/features/customer-portal/pages/PortalRewardsPages').then((m) => ({ default: m.PortalRewardsPage })));
const PortalSavingsPage = lazy(() => import('@/features/customer-portal/pages/PortalSavingsPage').then((m) => ({ default: m.PortalSavingsPage })));
const PortalOffersPage = lazy(() => import('@/features/customer-portal/pages/PortalMorePages').then((m) => ({ default: m.PortalOffersPage })));
const PortalProfilePage = lazy(() => import('@/features/customer-portal/pages/PortalMorePages').then((m) => ({ default: m.PortalProfilePage })));
const PortalReviewsPage = lazy(() => import('@/features/customer-portal/pages/PortalMorePages').then((m) => ({ default: m.PortalReviewsPage })));
const PortalPaymentMethodsPage = lazy(() => import('@/features/customer-portal/pages/PortalSupportPrivacyPages').then((m) => ({ default: m.PortalPaymentMethodsPage })));
const PortalPrivacyPage = lazy(() => import('@/features/customer-portal/pages/PortalSupportPrivacyPages').then((m) => ({ default: m.PortalPrivacyPage })));
const PortalSupportPage = lazy(() => import('@/features/customer-portal/pages/PortalSupportPrivacyPages').then((m) => ({ default: m.PortalSupportPage })));
const PortalQuotePage = lazy(() => import('@/features/customer-portal/pages/PortalQuotePage').then((m) => ({ default: m.PortalQuotePage })));
const PortalBookPage = lazy(() => import('@/features/customer-portal/pages/PortalBookPage').then((m) => ({ default: m.PortalBookPage })));
const CustomerRideBookPage = lazy(() =>
  import('@/features/rides-customer/pages/CustomerRideBookPage').then((m) => ({ default: m.CustomerRideBookPage })),
);
const CustomerRideDetailPage = lazy(() =>
  import('@/features/rides-customer/pages/CustomerRideDetailPage').then((m) => ({ default: m.CustomerRideDetailPage })),
);
const DashboardPage = lazy(() => import('@/features/dashboard/pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const CommandCenterPage = lazy(() => import('@/features/operations/pages/CommandCenterPage').then((m) => ({ default: m.CommandCenterPage })));
import { PublicLayout } from '@/features/public/layouts/PublicLayout';
const PublicDeliveryBookingPage = lazy(() =>
  import('@/features/public/pages/DeliveryBookingPage').then((m) => ({ default: m.DeliveryBookingPage })),
);
const PublicDeliveryTrackingPage = lazy(() =>
  import('@/features/public/pages/DeliveryTrackingPage').then((m) => ({ default: m.DeliveryTrackingPage })),
);
const PublicRideTrackingPage = lazy(() =>
  import('@/features/rides-customer/pages/RidePublicTrackingPage').then((m) => ({ default: m.RidePublicTrackingPage })),
);
const RiderJobFlowPage = lazy(() =>
  import('@/features/rider/pages/RiderJobFlowPage').then((m) => ({ default: m.RiderJobFlowPage })),
);
const RiderAppShell = lazy(() =>
  import('@/features/rider/components/RiderAppShell').then((m) => ({ default: m.RiderAppShell })),
);
const RiderHomePage = lazy(() =>
  import('@/features/rider/pages/RiderHomePage').then((m) => ({ default: m.RiderHomePage })),
);
const RiderEarningsPage = lazy(() =>
  import('@/features/rider/pages/RiderEarningsPage').then((m) => ({ default: m.RiderEarningsPage })),
);
const RiderMilestonesPage = lazy(() =>
  import('@/features/rider/pages/RiderMilestonesPage').then((m) => ({ default: m.RiderMilestonesPage })),
);
const RiderPlanPage = lazy(() =>
  import('@/features/rider/pages/RiderPlanPage').then((m) => ({ default: m.RiderPlanPage })),
);
const RiderShiftPage = lazy(() =>
  import('@/features/rider/pages/RiderShiftPage').then((m) => ({ default: m.RiderShiftPage })),
);
const RiderDocumentsPage = lazy(() =>
  import('@/features/rider/pages/RiderDocumentsPage').then((m) => ({ default: m.RiderDocumentsPage })),
);
const RiderInboxPage = lazy(() =>
  import('@/features/rider/pages/RiderInboxPage').then((m) => ({ default: m.RiderInboxPage })),
);
const RiderSupportPage = lazy(() =>
  import('@/features/rider/pages/RiderSupportPage').then((m) => ({ default: m.RiderSupportPage })),
);
const RiderRideModePage = lazy(() =>
  import('@/features/rider/pages/RiderRideModePage').then((m) => ({ default: m.RiderRideModePage })),
);
const PublicHomePage = lazy(() => import('@/features/public/pages/HomePage').then((m) => ({ default: m.HomePage })));
const PublicServicesPage = lazy(() => import('@/features/public/pages/ServicesPage').then((m) => ({ default: m.ServicesPage })));
const PublicFleetPage = lazy(() => import('@/features/public/pages/FleetPage').then((m) => ({ default: m.FleetPage })));
const PublicMarketplacePage = lazy(() => import('@/features/public/pages/MarketplacePage').then((m) => ({ default: m.MarketplacePage })));
const PublicMarketplaceListingPage = lazy(() =>
  import('@/features/public/pages/MarketplaceListingPage').then((m) => ({ default: m.MarketplaceListingPage })),
);
const PublicMarketplaceRidePage = lazy(() =>
  import('@/features/public/pages/MarketplaceRidePage').then((m) => ({ default: m.MarketplaceRidePage })),
);
const PublicMarketplaceBookingPage = lazy(() =>
  import('@/features/public/pages/MarketplaceBookingPage').then((m) => ({ default: m.MarketplaceBookingPage })),
);
const PublicMarketplaceReviewPage = lazy(() =>
  import('@/features/public/pages/MarketplaceReviewPage').then((m) => ({ default: m.MarketplaceReviewPage })),
);
const PublicMarketplaceDisputePage = lazy(() =>
  import('@/features/public/pages/MarketplaceDisputePage').then((m) => ({ default: m.MarketplaceDisputePage })),
);
const PublicBookingPage = lazy(() => import('@/features/public/pages/PublicBookingPage').then((m) => ({ default: m.PublicBookingPage })));
const CataloguePage = lazy(() => import('@/features/superadmin/CataloguePage').then((m) => ({ default: m.CataloguePage })));
const SuperadminGovernancePage = lazy(() => import('@/features/superadmin/SuperadminGovernancePage').then((m) => ({ default: m.SuperadminGovernancePage })));
const SuperadminTenant360Page = lazy(() => import('@/features/superadmin/SuperadminTenant360Page').then((m) => ({ default: m.SuperadminTenant360Page })));
const BillingOperationsPage = lazy(() => import('@/features/superadmin/BillingOperationsPage').then((m) => ({ default: m.BillingOperationsPage })));
const PublicTrackingPage = lazy(() => import('@/features/public/pages/PublicTrackingPage').then((m) => ({ default: m.PublicTrackingPage })));
const PublicRelayTrackingPage = lazy(() => import('@/features/public/pages/PublicRelayTrackingPage').then((m) => ({ default: m.PublicRelayTrackingPage })));
const PublicGuestRecoveryPage = lazy(() => import('@/features/public/pages/PublicGuestRecoveryPage').then((m) => ({ default: m.PublicGuestRecoveryPage })));
const PublicPricingPage = lazy(() => import('@/features/public/pages/PricingPage').then((m) => ({ default: m.PricingPage })));
const PublicAboutPage = lazy(() => import('@/features/public/pages/AboutPage').then((m) => ({ default: m.AboutPage })));
const PublicContactPage = lazy(() => import('@/features/public/pages/ContactPage').then((m) => ({ default: m.ContactPage })));
const PublicFaqPage = lazy(() => import('@/features/public/pages/FaqPage').then((m) => ({ default: m.FaqPage })));
const CustomerHomePage = lazy(() => import('@/features/customer/pages/CustomerHomePage').then((m) => ({ default: m.CustomerHomePage })));
const NotificationsPage = lazy(() => import('@/features/notifications/pages/NotificationsPage').then((m) => ({ default: m.NotificationsPage })));
const SuperadminNotificationTemplatesPage = lazy(() =>
  import('@/features/notifications/pages/SuperadminNotificationTemplatesPage').then((m) => ({
    default: m.SuperadminNotificationTemplatesPage,
  })),
);
const AdminNotificationTemplatesPage = lazy(() =>
  import('@/features/notifications/pages/AdminNotificationTemplatesPage').then((m) => ({
    default: m.AdminNotificationTemplatesPage,
  })),
);
const AdminNotificationOpsPage = lazy(() =>
  import('@/features/notifications/pages/AdminNotificationOpsPage').then((m) => ({
    default: m.AdminNotificationOpsPage,
  })),
);
const SuperadminNotificationOpsPage = lazy(() =>
  import('@/features/notifications/pages/SuperadminNotificationOpsPage').then((m) => ({
    default: m.SuperadminNotificationOpsPage,
  })),
);
const SuperadminFxPage = lazy(() =>
  import('@/features/superadmin/SuperadminFxPage').then((m) => ({ default: m.SuperadminFxPage })),
);
const SuperadminMessagingPage = lazy(() =>
  import('@/features/superadmin/SuperadminMessagingPage').then((m) => ({
    default: m.SuperadminMessagingPage,
  })),
);
const AiOptimizerPage = lazy(() => import('@/features/operations/AiOptimizerPage').then((m) => ({ default: m.AiOptimizerPage })));
const AdminSubscriptionsPage = lazy(() => import('@/features/finance/AdminSubscriptionsPage').then((m) => ({ default: m.AdminSubscriptionsPage })));
const AdminContractManager = lazy(() => import('@/features/bookings/AdminContractManager').then((m) => ({ default: m.AdminContractManager })));
const CustomerSubscriptionPage = lazy(() => import('@/features/customer-portal/CustomerSubscriptionPage').then((m) => ({ default: m.CustomerSubscriptionPage })));
const CustomerESignPage = lazy(() => import('@/features/customer-portal/CustomerESignPage').then((m) => ({ default: m.CustomerESignPage })));
const AdminContractsListPage = lazy(() => import('@/features/bookings/pages/AdminContractsListPage').then((m) => ({ default: m.AdminContractsListPage })));
const DriverDutyPage = lazy(() => import('@/features/drivers/pages/DriverDutyPage').then((m) => ({ default: m.DriverDutyPage })));
const DriverBookingsPage = lazy(() => import('@/features/drivers/pages/DriverBookingsPage').then((m) => ({ default: m.DriverBookingsPage })));
const DriverDispatchPage = lazy(() => import('@/features/drivers/pages/DriverDispatchPage').then((m) => ({ default: m.DriverDispatchPage })));
const DriverAvailabilityPage = lazy(() => import('@/features/drivers/pages/DriverAvailabilityPage').then((m) => ({ default: m.DriverAvailabilityPage })));
const PromotionsPage = lazy(() => import('@/features/sales/pages/PromotionsPage').then((m) => ({ default: m.PromotionsPage })));
const DataExportPage = lazy(() => import('@/features/settings/pages/DataExportPage').then((m) => ({ default: m.DataExportPage })));
const DriverTripsHistoryPage = lazy(() => import('@/features/drivers/pages/DriverTripsHistoryPage').then((m) => ({ default: m.DriverTripsHistoryPage })));
const DriverProfilePage = lazy(() => import('@/features/drivers/pages/DriverProfilePage').then((m) => ({ default: m.DriverProfilePage })));
const PortalContractsPage = lazy(() => import('@/features/customer-portal/pages/PortalContractsPage').then((m) => ({ default: m.PortalContractsPage })));
const AdminFinancePage = lazy(() => import('@/features/finance/pages/AdminFinancePage').then((m) => ({ default: m.AdminFinancePage })));
const RevenueCollectionsPage = lazy(() => import('@/features/finance/pages/RevenueCollectionsPage').then((m) => ({ default: m.RevenueCollectionsPage })));
const DriverPayrollPage = lazy(() => import('@/features/finance/pages/DriverPayrollPage').then((m) => ({ default: m.DriverPayrollPage })));
const AccountingExportPage = lazy(() => import('@/features/finance/pages/AccountingExportPage').then((m) => ({ default: m.AccountingExportPage })));
const OperationalExpensesPage = lazy(() => import('@/features/finance/pages/OperationalExpensesPage').then((m) => ({ default: m.OperationalExpensesPage })));
const PaymentRemindersPage = lazy(() => import('@/features/finance/pages/PaymentRemindersPage').then((m) => ({ default: m.PaymentRemindersPage })));
import { NotFoundPage } from '@/app/pages/NotFoundPage';
import { ForbiddenPage } from '@/app/pages/ForbiddenPage';
const SalesDashboardPage = lazy(() => import('@/features/sales/pages/SalesDashboardPage').then((m) => ({ default: m.SalesDashboardPage })));
const SalesLeadListPage = lazy(() => import('@/features/sales/pages/SalesLeadListPage').then((m) => ({ default: m.SalesLeadListPage })));
const SalesPipelinePage = lazy(() => import('@/features/sales/pages/SalesPipelinePage').then((m) => ({ default: m.SalesPipelinePage })));
const SalesBookingsPage = lazy(() => import('@/features/sales/pages/SalesBookingsPage').then((m) => ({ default: m.SalesBookingsPage })));
const SalesFollowUpsPage = lazy(() => import('@/features/sales/pages/SalesFollowUpsPage').then((m) => ({ default: m.SalesFollowUpsPage })));
const SalesPackagesPage = lazy(() => import('@/features/sales/pages/SalesPackagesPage').then((m) => ({ default: m.SalesPackagesPage })));
const SalesVehiclesPage = lazy(() => import('@/features/sales/pages/SalesVehiclesPage').then((m) => ({ default: m.SalesVehiclesPage })));
const SalesDriversPage = lazy(() => import('@/features/sales/pages/SalesDriversPage').then((m) => ({ default: m.SalesDriversPage })));
const SalesAvailabilityPage = lazy(() => import('@/features/sales/pages/SalesAvailabilityPage').then((m) => ({ default: m.SalesAvailabilityPage })));
const SalesDispatchPage = lazy(() => import('@/features/sales/pages/SalesDispatchPage').then((m) => ({ default: m.SalesDispatchPage })));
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
const SuperadminRewardProgramsPage = lazy(() =>
  import(/* webpackChunkName: "superadmin-pages" */ '@/features/superadmin/SuperadminRewardProgramsPage').then((m) => ({
    default: m.SuperadminRewardProgramsPage,
  })),
);
const SuperadminCostGovernancePage = lazy(() =>
  import(/* webpackChunkName: "superadmin-pages" */ '@/features/superadmin/SuperadminCostGovernancePage').then((m) => ({
    default: m.SuperadminCostGovernancePage,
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
const SuperadminKnowledgeBasePage = lazy(() =>
  import(/* webpackChunkName: "superadmin-pages" */ '@/features/superadmin/SuperadminKnowledgeBasePage').then((m) => ({
    default: m.SuperadminKnowledgeBasePage,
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
const PartnerStatementPage = lazy(() =>
  import(/* webpackChunkName: "partner-pages" */ '@/features/partner/PartnerStatementPage').then((m) => ({
    default: m.PartnerStatementPage,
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
const VendorDashboardPage = lazy(() =>
  import(/* webpackChunkName: "vendor-pages" */ '@/features/vendor/pages/VendorDashboardPage').then((m) => ({
    default: m.VendorDashboardPage,
  })),
);
const VendorListingsPage = lazy(() =>
  import(/* webpackChunkName: "vendor-pages" */ '@/features/vendor/pages/VendorListingsPage').then((m) => ({
    default: m.VendorListingsPage,
  })),
);
const VendorRidesPage = lazy(() =>
  import(/* webpackChunkName: "vendor-pages" */ '@/features/vendor/pages/VendorRidesPage').then((m) => ({
    default: m.VendorRidesPage,
  })),
);
const VendorProfilePage = lazy(() =>
  import(/* webpackChunkName: "vendor-pages" */ '@/features/vendor/pages/VendorProfilePage').then((m) => ({
    default: m.VendorProfilePage,
  })),
);
const VendorBookingsPage = lazy(() =>
  import(/* webpackChunkName: "vendor-pages" */ '@/features/vendor/pages/VendorBookingsPage').then((m) => ({
    default: m.VendorBookingsPage,
  })),
);
const VendorBookingDetailPage = lazy(() =>
  import(/* webpackChunkName: "vendor-pages" */ '@/features/vendor/pages/VendorBookingDetailPage').then((m) => ({
    default: m.VendorBookingDetailPage,
  })),
);
const VendorPortalPayoutsPage = lazy(() =>
  import(/* webpackChunkName: "vendor-pages" */ '@/features/vendor/pages/VendorPayoutsPage').then((m) => ({
    default: m.VendorPayoutsPage,
  })),
);
const VendorDisputesPage = lazy(() =>
  import(/* webpackChunkName: "vendor-pages" */ '@/features/vendor/pages/VendorDisputesPage').then((m) => ({
    default: m.VendorDisputesPage,
  })),
);
const VendorReviewsPage = lazy(() =>
  import(/* webpackChunkName: "vendor-pages" */ '@/features/vendor/pages/VendorReviewsPage').then((m) => ({
    default: m.VendorReviewsPage,
  })),
);
const AdminMarketplaceSellersPage = lazy(() =>
  import(/* webpackChunkName: "marketplace-pages" */ '@/features/marketplace/pages/AdminMarketplaceSellersPage').then((m) => ({
    default: m.AdminMarketplaceSellersPage,
  })),
);
const AdminMarketplaceListingsPage = lazy(() =>
  import(/* webpackChunkName: "marketplace-pages" */ '@/features/marketplace/pages/AdminMarketplaceListingsPage').then((m) => ({
    default: m.AdminMarketplaceListingsPage,
  })),
);
const AdminMarketplaceTrustPage = lazy(() =>
  import(/* webpackChunkName: "marketplace-pages" */ '@/features/marketplace/pages/AdminMarketplaceTrustPage').then((m) => ({
    default: m.AdminMarketplaceTrustPage,
  })),
);
const AdminMarketplaceAccessPage = lazy(() =>
  import(/* webpackChunkName: "marketplace-pages" */ '@/features/marketplace/pages/AdminMarketplaceAccessPage').then((m) => ({
    default: m.AdminMarketplaceAccessPage,
  })),
);
const MarketplaceEnterpriseReportPage = lazy(() =>
  import(/* webpackChunkName: "marketplace-pages" */ '@/features/marketplace/pages/MarketplaceEnterpriseReportPage').then((m) => ({
    default: m.MarketplaceEnterpriseReportPage,
  })),
);
const AdminMarketplaceBookingLookupPage = lazy(() =>
  import(/* webpackChunkName: "marketplace-pages" */ '@/features/marketplace/pages/AdminMarketplaceBookingPage').then((m) => ({
    default: m.AdminMarketplaceBookingLookupPage,
  })),
);
const AdminMarketplaceBookingDetailPage = lazy(() =>
  import(/* webpackChunkName: "marketplace-pages" */ '@/features/marketplace/pages/AdminMarketplaceBookingPage').then((m) => ({
    default: m.AdminMarketplaceBookingDetailPage,
  })),
);
const SellerRegisterPage = lazy(() =>
  import(/* webpackChunkName: "public-pages" */ '@/features/public/pages/SellerRegisterPage').then((m) => ({
    default: m.SellerRegisterPage,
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
const AdminSaaSBillingPage = lazy(() => import('@/features/admin/AdminSaaSBillingPage').then((m) => ({ default: m.AdminSaaSBillingPage })));
const OnboardingPage = lazy(() => import('@/features/onboarding/OnboardingPage').then((m) => ({ default: m.OnboardingPage })));
const TenantSupportPage = lazy(() => import('@/features/admin/TenantSupportPage').then((m) => ({ default: m.TenantSupportPage })));
const VendorPayoutsPage = lazy(() => import('@/features/admin/VendorPayoutsPage').then((m) => ({ default: m.VendorPayoutsPage })));
const PlatformOffersPage = lazy(() => import('@/features/admin/PlatformOffersPage').then((m) => ({ default: m.PlatformOffersPage })));
const SaasInvoicesPage = lazy(() => import('@/features/admin/SaasInvoicesPage').then((m) => ({ default: m.SaasInvoicesPage })));
const RegisterPage = lazy(() => import('@/features/auth/pages/RegisterPage').then((m) => ({ default: m.RegisterPage })));

/**
 * Phase 2 routes: auth + RBAC screens.
 * Domain routes (crm, bookings, fleet, …) land here in later phases.
 */
const PublicSaasPage = lazy(() =>
  import('@/features/public/pages/SaasPage').then((m) => ({ default: m.SaasPage })),
);
const PublicCaasPage = lazy(() =>
  import('@/features/public/pages/CaasPage').then((m) => ({ default: m.CaasPage })),
);
const PublicFleetDetailPage = lazy(() =>
  import('@/features/public/pages/FleetDetailPage').then((m) => ({ default: m.FleetDetailPage })),
);
const PublicBlogPage = lazy(() =>
  import('@/features/public/pages/BlogPage').then((m) => ({ default: m.BlogPage })),
);
const PublicBlogPostPage = lazy(() =>
  import('@/features/public/pages/BlogPostPage').then((m) => ({ default: m.BlogPostPage })),
);
const PublicLegalPage = lazy(() =>
  import('@/features/public/pages/LegalPage').then((m) => ({ default: m.LegalPage })),
);
const BlogAdminPage = lazy(() =>
  import('@/features/content/pages/BlogAdminPage').then((m) => ({ default: m.BlogAdminPage })),
);
const PricingAdminPage = lazy(() =>
  import('@/features/content/pages/PricingAdminPage').then((m) => ({ default: m.PricingAdminPage })),
);
const NewsletterAdminPage = lazy(() =>
  import('@/features/content/pages/NewsletterAdminPage').then((m) => ({
    default: m.NewsletterAdminPage,
  })),
);
const CaasAdminPage = lazy(() =>
  import('@/features/content/pages/CaasAdminPage').then((m) => ({ default: m.CaasAdminPage })),
);

function PublicChunk({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="pub-section">
          <div className="pub-container">
            <p className="text-sm font-semibold text-[var(--pub-ink-mute)]">Loading…</p>
          </div>
        </div>
      }
    >
      {children}
    </Suspense>
  );
}

export const router = createBrowserRouter(
  [
  { path: '/login', element: <LoginPage /> },
  { path: '/register', element: <RegisterPage /> },
  { path: '/forgot-password', element: <ForgotPasswordPage /> },
  { path: '/reset-password', element: <ResetPasswordPage /> },
  { path: '/accept-invite', element: <AcceptInvitePage /> },
  { path: '/verify-email', element: <VerifyEmailPage /> },
  { path: '/403', element: <ForbiddenPage /> },
  { path: '/quotes/view/:id', element: <CustomerQuoteViewPage /> },
  {
    path: '/rider',
    element: (
      <Chunk>
        <RiderAppShell />
      </Chunk>
    ),
    children: [
      { index: true, element: <Chunk><RiderHomePage /></Chunk> },
      { path: 'login', element: <Navigate to="/rider/ride" replace /> },
      { path: 'jobs', element: <Chunk><RiderJobFlowPage /></Chunk> },
      { path: 'ride', element: <Chunk><RiderRideModePage /></Chunk> },
      { path: 'earnings', element: <Chunk><RiderEarningsPage /></Chunk> },
      { path: 'milestones', element: <Chunk><RiderMilestonesPage /></Chunk> },
      { path: 'plan', element: <Chunk><RiderPlanPage /></Chunk> },
      { path: 'subscription', element: <Chunk><RiderPlanPage /></Chunk> },
      { path: 'shift', element: <Chunk><RiderShiftPage /></Chunk> },
      { path: 'documents', element: <Chunk><RiderDocumentsPage /></Chunk> },
      { path: 'onboarding', element: <Chunk><RiderDocumentsPage /></Chunk> },
      { path: 'inbox', element: <Chunk><RiderInboxPage /></Chunk> },
      { path: 'support', element: <Chunk><RiderSupportPage /></Chunk> },
    ],
  },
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
      { path: 'cost-governance', element: <SuperadminCostGovernancePage />, handle: { crumb: 'Cost governance' } },
      { path: 'subscriptions-roster', element: <SuperadminSubscriptionRosterPage />, handle: { crumb: 'Subscription Roster' } },
      { path: 'payouts-settlements', element: <SuperadminPayoutsSettlementsPage />, handle: { crumb: 'Payouts & Vendor Settlements' } },
      { path: 'broadcast-offers', element: <SuperadminBroadcastOffersPage />, handle: { crumb: 'Broadcast Offers & Alerts' } },
      { path: 'notification-templates', element: <SuperadminNotificationTemplatesPage />, handle: { crumb: 'Notification Templates' } },
      { path: 'notification-ops', element: <SuperadminNotificationOpsPage />, handle: { crumb: 'Notification Operations' } },
      { path: 'fx', element: <SuperadminFxPage />, handle: { crumb: 'FX & Currency Desk' } },
      { path: 'messaging', element: <SuperadminMessagingPage />, handle: { crumb: 'Messaging and push' } },
      { path: 'branding', element: <SuperadminBrandingPage />, handle: { crumb: 'Platform Branding' } },
      { path: 'audit-logs', element: <SuperadminAuditLogsPage />, handle: { crumb: 'Security Audit Logs' } },
      { path: 'system-health', element: <SuperadminSystemHealthPage />, handle: { crumb: 'System Health' } },
      { path: 'team', element: <SuperadminTeamPage />, handle: { crumb: 'Team Roster' } },
      { path: 'commissions', element: <SuperadminPartnerCommissionsPage />, handle: { crumb: 'Partner Commissions Hub' } },
      { path: 'reward-programs', element: <SuperadminRewardProgramsPage />, handle: { crumb: 'Reward Programs' } },
      { path: 'support-tickets', element: <SuperadminSupportTicketsPage />, handle: { crumb: 'Support Desk Tickets' } },
      { path: 'knowledge-base', element: <SuperadminKnowledgeBasePage />, handle: { crumb: 'Support Knowledge Base' } },
      { path: 'catalogue', element: <CataloguePage />, handle: { crumb: 'Unified Catalogue' } },
      { path: 'rides/zones', element: <RidesZonesPage />, handle: { crumb: 'Ride Zones & Pincodes' } },
      { path: 'governance', element: <SuperadminGovernancePage />, handle: { crumb: 'Governance Console' } },
      { path: 'billing-operations', element: <BillingOperationsPage />, handle: { crumb: 'Billing Operations' } },
      { path: 'tenants/:id/360', element: <SuperadminTenant360Page />, handle: { crumb: 'Tenant 360' } },
      { path: 'enterprise-contracts', element: <SuperadminEnterpriseContractsPage />, handle: { crumb: 'Enterprise SLA Contracts' } },
      { path: 'dlt-templates', element: <SuperadminDltTemplatesPage />, handle: { crumb: 'DLT SMS & WhatsApp Templates' } },
      { path: 'marketplace/sellers', element: <Chunk><AdminMarketplaceSellersPage /></Chunk>, handle: { crumb: 'Marketplace Sellers' } },
      { path: 'marketplace/listings', element: <Chunk><AdminMarketplaceListingsPage /></Chunk>, handle: { crumb: 'Marketplace Listings' } },
      { path: 'marketplace/trust', element: <Chunk><AdminMarketplaceTrustPage /></Chunk>, handle: { crumb: 'Marketplace Trust' } },
      { path: 'marketplace/access', element: <Chunk><AdminMarketplaceAccessPage /></Chunk>, handle: { crumb: 'Marketplace Access' } },
      { path: 'marketplace/report', element: <Chunk><MarketplaceEnterpriseReportPage /></Chunk>, handle: { crumb: 'Marketplace Report' } },
      { path: 'marketplace/bookings', element: <Chunk><AdminMarketplaceBookingLookupPage /></Chunk>, handle: { crumb: 'Marketplace Bookings' } },
      { path: 'marketplace/bookings/:id', element: <Chunk><AdminMarketplaceBookingDetailPage /></Chunk>, handle: { crumb: 'Marketplace Booking Detail' } },
    ],
  },
  {
    path: '/admin/get-started',
    element: (
      <ProtectedRoute>
        <AdminPortalGuard>
          <Chunk>
            <OnboardingPage />
          </Chunk>
        </AdminPortalGuard>
      </ProtectedRoute>
    ),
  },
  {
    path: '/admin',
    element: (
      <ProtectedRoute>
        <AdminPortalGuard>
          <Chunk>
            <AdminShell />
          </Chunk>
        </AdminPortalGuard>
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
        path: 'command-center',
        element: (
          <RequirePermission permission="bookings.view">
            <CommandCenterPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Command Center' },
      },
      {
        path: 'control-center',
        element: (
          <RequirePermission permission="settings.manage">
            <TenantControlCenterPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Control Center' },
      },
      {
        path: 'entitlements',
        element: (
          <RequirePermission permission="settings.manage">
            <TenantEntitlementsPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Plan and usage' },
      },
      {
        path: 'integrations',
        element: (
          <RequirePermission permission="settings.manage" feature="apiWebhooks">
            <TenantIntegrationsPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Apps and connections' },
      },
      {
        path: 'messaging',
        element: (
          <RequirePermission permission="settings.manage">
            <AdminMessagingPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Messaging and delivery' },
      },
      {
        path: 'meta',
        element: (
          <RequirePermission permission="settings.manage">
            <AdminMetaPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Meta lead ads' },
      },
      {
        path: 'audit-logs',
        element: (
          <RequirePermission permission="settings.manage">
            <TenantAuditLogsPage />
          </RequirePermission>
        ),
        handle: { crumb: 'History of changes' },
      },
      {
        path: 'owner-dashboard',
        element: (
          <RequirePermission permission="reports.view">
            <ConsolidatedDashboardPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Owner Dashboard' },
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
        path: 'reviews',
        element: (
          <RequirePermission permission="customers.view">
            <ReviewModerationPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Review moderation' },
      },
      {
        path: 'customers/success',
        element: (
          <RequirePermission permission="customers.view">
            <CustomerSuccessPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Customer success' },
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
        path: 'bookings/automation',
        element: (
          <RequirePermission permission="bookings.view">
            <BookingAutomationPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Booking automation' },
      },
      {
        path: 'staff-routes',
        element: (
          <RequirePermission permission="bookings.view">
            <StaffRouteRosterPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Staff route roster' },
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
        path: 'offline-queue',
        element: (
          <RequirePermission permission={['inspection.manage', 'settings.manage']} match="any">
            <OfflineQueuePage />
          </RequirePermission>
        ),
        handle: { crumb: 'Saved on this device' },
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
          <RequirePermission permission="bookings.view" feature="dispatchDriverDuty">
            <DispatchBoardPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Dispatch' },
      },
      {
        path: 'relay',
        element: (
          <RequirePermission permission="bookings.view">
            <RelayDispatchPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Relay dispatch' },
      },
      {
        path: 'delivery/ops',
        element: (
          <RequirePermission permission={ROUTE_PERMISSIONS.deliveryOpsLive}>
            <DeliveryLiveOpsPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Delivery live ops' },
      },
      {
        path: 'rides/ops',
        element: (
          <RequirePermission permission={ROUTE_PERMISSIONS.ridesOpsLive}>
            <RidesLiveOpsPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Rides live ops' },
      },
      {
        path: 'rides/settlements',
        element: (
          <RequirePermission permission={ROUTE_PERMISSIONS.ridesSettlements}>
            <RidesSettlementsPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Rides settlements' },
      },
      {
        path: 'rides/launch',
        element: (
          <RequirePermission permission={ROUTE_PERMISSIONS.ridesLaunch}>
            <RidesLaunchPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Rides launch gates' },
      },
      {
        path: 'rides/zones',
        element: (
          <RequirePermission permission={ROUTE_PERMISSIONS.ridesZones}>
            <RidesZonesPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Rides zones' },
      },
      {
        path: 'rides/rate-cards',
        element: (
          <RequirePermission permission={ROUTE_PERMISSIONS.ridesRateCards}>
            <RidesRateCardsPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Rides rate cards' },
      },
      {
        path: 'rides/pass',
        element: (
          <RequirePermission permission={ROUTE_PERMISSIONS.ridesPassConfig}>
            <RidesPassConfigPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Rides pass config' },
      },
      {
        path: 'rides/support',
        element: (
          <RequirePermission permission={ROUTE_PERMISSIONS.ridesSupport}>
            <RidesSupportPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Rides support queue' },
      },
      {
        path: 'rides/engagement',
        element: (
          <RequirePermission permission={ROUTE_PERMISSIONS.ridesEngagement}>
            <RidesEngagementPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Engagement pushes' },
      },
      {
        path: 'delivery/observability',
        element: (
          <RequirePermission permission={ROUTE_PERMISSIONS.deliveryObservability}>
            <DeliveryObservabilityPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Delivery observability' },
      },
      {
        path: 'riders',
        element: (
          <RequirePermission permission={ROUTE_PERMISSIONS.riderDirectory}>
            <RiderDirectoryPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Rider directory' },
      },
      {
        path: 'rider-plans',
        element: (
          <RequirePermission permission={ROUTE_PERMISSIONS.riderPlans}>
            <RiderPlansAdminPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Rider plans' },
      },
      {
        path: 'rider-payouts',
        element: (
          <RequirePermission permission={ROUTE_PERMISSIONS.riderPayouts}>
            <RiderPayoutsAdminPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Rider payouts' },
      },
      {
        path: 'reward-programs',
        element: (
          <RequirePermission permission={ROUTE_PERMISSIONS.rewardPrograms}>
            <RewardProgramsAdminPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Reward programs' },
      },
      {
        path: 'reward-programs/grants',
        element: (
          <RequirePermission permission={ROUTE_PERMISSIONS.rewardProgramGrants}>
            <RewardGrantsBudgetPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Reward grants & budget' },
      },
      {
        path: 'reward-programs/:programId',
        element: (
          <RequirePermission permission={ROUTE_PERMISSIONS.rewardPrograms}>
            <RewardProgramEditorPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Reward program editor' },
      },
      {
        path: 'ai-optimizer',
        element: (
          <RequirePermission permission="bookings.view" feature="dispatchDriverDuty">
            <AiOptimizerPage />
          </RequirePermission>
        ),
        handle: { crumb: 'AI Route & Shift Dispatcher' },
      },
      {
        path: 'asset-classes',
        element: (
          <RequirePermission permission="vehicles.view">
            <AssetClassesPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Asset classes' },
      },
      {
        path: 'asset-classes/:code',
        element: (
          <RequirePermission permission="vehicles.view">
            <AssetClassDetailPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Asset class' },
      },
      {
        path: 'telematics',
        element: (
          <RequirePermission permission="vehicles.view">
            <TelematicsPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Trackers & alerts' },
      },
      {
        path: 'allocations',
        element: (
          <RequirePermission permission="vehicles.view">
            <AllocationsPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Allocation Ledger' },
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
        handle: { crumb: 'Vehicle categories' },
      },
      {
        path: 'rate-cards',
        element: (
          <RequirePermission permission="quotes.view">
            <RateCardsPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Rate cards' },
      },
      {
        path: 'project-sites',
        element: (
          <RequirePermission permission="vehicles.view">
            <ProjectSitesPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Project sites' },
      },
      {
        path: 'fleet-ops',
        element: (
          <RequirePermission permission="vehicles.view">
            <FleetOpsPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Fleet operations' },
      },
      {
        path: 'marketplace',
        element: (
          <RequirePermission permission={ROUTE_PERMISSIONS.tenantMarketplace}>
            <Chunk><AdminMarketplaceSellersPage /></Chunk>
          </RequirePermission>
        ),
        handle: { crumb: 'Marketplace' },
      },
      {
        path: 'marketplace/trust',
        element: (
          <RequirePermission permission={ROUTE_PERMISSIONS.marketplaceTrust}>
            <Chunk><AdminMarketplaceTrustPage /></Chunk>
          </RequirePermission>
        ),
        handle: { crumb: 'Marketplace Trust' },
      },
      {
        path: 'marketplace/access',
        element: (
          <RequirePermission permission="roles.view">
            <Chunk><AdminMarketplaceAccessPage /></Chunk>
          </RequirePermission>
        ),
        handle: { crumb: 'Marketplace Access' },
      },
      {
        path: 'marketplace/report',
        element: (
          <RequirePermission permission="reports.view">
            <Chunk><MarketplaceEnterpriseReportPage /></Chunk>
          </RequirePermission>
        ),
        handle: { crumb: 'Marketplace Report' },
      },
      {
        path: 'marketplace/bookings',
        element: (
          <RequirePermission permission="bookings.view">
            <Chunk><AdminMarketplaceBookingLookupPage /></Chunk>
          </RequirePermission>
        ),
        handle: { crumb: 'Marketplace Bookings' },
      },
      {
        path: 'marketplace/bookings/:id',
        element: (
          <RequirePermission permission="bookings.view">
            <Chunk><AdminMarketplaceBookingDetailPage /></Chunk>
          </RequirePermission>
        ),
        handle: { crumb: 'Marketplace Booking Detail' },
      },
      {
        path: 'compliance',
        element: (
          <RequirePermission permission="vehicles.view">
            <ComplianceCenterPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Paperwork & safety' },
      },
      {
        path: 'features',
        element: (
          <RequirePermission permission="vehicles.view">
            <FeaturesPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Vehicle features' },
      },
      {
        path: 'documents',
        element: (
          <RequirePermission permission="vehicle.documents">
            <DocumentsPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Fleet papers' },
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
        path: 'accounting-export',
        element: (
          <RequirePermission permission="reports.export">
            <AccountingExportPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Accounting export' },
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
        path: 'website/blog',
        element: (
          <RequirePermission permission="content.manage">
            <BlogAdminPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Website · Blog' },
      },
      {
        path: 'website/pricing',
        element: (
          <RequirePermission permission="content.manage">
            <PricingAdminPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Website · Pricing' },
      },
      {
        path: 'website/newsletter',
        element: (
          <RequirePermission permission="content.manage">
            <NewsletterAdminPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Website · Newsletter' },
      },
      {
        path: 'website/caas',
        element: (
          <RequirePermission permission="content.manage">
            <CaasAdminPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Website · CaaS plans' },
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
        path: 'reconciliation',
        element: (
          <RequirePermission permission="payments.view">
            <ReconciliationPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Payment matching' },
      },
      {
        path: 'gst',
        element: (
          <RequirePermission permission="invoices.view">
            <GstReconciliationPage />
          </RequirePermission>
        ),
        handle: { crumb: 'GST & E-Invoice' },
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
        path: 'corporate-billing',
        element: (
          <RequirePermission permission="invoices.view">
            <CorporateBillingPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Corporate monthly billing' },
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
          <RequirePermission permission="rewards.view" feature="rewards">
            <RewardsPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Rewards' },
      },
      {
        path: 'referrals',
        element: (
          <RequirePermission permission="referrals.view" feature="referrals">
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
        path: 'reports/360',
        element: (
          <RequirePermission permission="reports.view">
            <Reports360Page />
          </RequirePermission>
        ),
        handle: { crumb: 'Asset & Operator 360' },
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
        handle: { crumb: 'Subscription and billing' },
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
        path: 'settings/services',
        element: (
          <RequirePermission permission="settings.manage">
            <ServiceCataloguePage />
          </RequirePermission>
        ),
        handle: { crumb: 'Services & pricing' },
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
        path: 'approvals',
        element: (
          <RequirePermission
            permission={['settings.manage', 'inspection.manage', 'payments.refund', 'payments.manage', 'invoices.manage']}
            match="any"
          >
            <ApprovalsPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Approvals' },
      },
      {
        path: 'account',
        element: (
          <RequirePermission permission="settings.manage">
            <AccountConsolePage />
          </RequirePermission>
        ),
        handle: { crumb: 'Account & billing' },
      },
      {
        path: 'privacy',
        element: (
          <RequirePermission permission="settings.manage">
            <PrivacyRequestsPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Privacy and data requests' },
      },
      {
        path: 'outbox',
        element: (
          <RequirePermission permission="settings.manage">
            <OutboxPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Connected app updates' },
      },
      {
        path: 'pilot-uat',
        element: (
          <RequireRole roles={['TENANT_ADMIN', 'STAFF']}>
            <PilotUatPage />
          </RequireRole>
        ),
        handle: { crumb: 'Pilot UAT sign-off' },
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
        path: 'notification-templates',
        element: (
          <RequirePermission permission={ROUTE_PERMISSIONS.notificationTemplates}>
            <AdminNotificationTemplatesPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Notification Templates' },
      },
      {
        path: 'notification-ops',
        element: (
          <RequirePermission permission={ROUTE_PERMISSIONS.notificationOps}>
            <AdminNotificationOpsPage />
          </RequirePermission>
        ),
        handle: { crumb: 'Notification Operations' },
      },
      {
        path: 'ai-optimizer',
        element: (
          <RequirePermission permission="bookings.view" feature="dispatchDriverDuty">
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
        handle: { crumb: 'Tax invoices' },
      },
      {
        path: 'promotions',
        element: (
          <RequirePermission permission="discounts.manage" feature="whatsappSms">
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
        handle: { crumb: 'Customer Details' },
      },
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
      { path: 'dashboard', element: <Chunk><PartnerDashboardPage /></Chunk>, handle: { crumb: 'Partner Dashboard' } },
      { path: 'referrals', element: <Chunk><PartnerReferralsPage /></Chunk>, handle: { crumb: 'Referral Links & Promos' } },
      { path: 'tenants', element: <Chunk><PartnerTenantsPage /></Chunk>, handle: { crumb: 'Referred Tenants' } },
      { path: 'payouts', element: <Chunk><PartnerPayoutsPage /></Chunk>, handle: { crumb: 'Commission Payouts' } },
      { path: 'statement', element: <Chunk><PartnerStatementPage /></Chunk>, handle: { crumb: 'Statement & Compliance' } },
      { path: 'analytics', element: <Chunk><PartnerAnalyticsPage /></Chunk>, handle: { crumb: 'Partner Analytics' } },
    ],
  },
  { path: '/partner/register', element: <Chunk><PartnerRegisterPage /></Chunk> },
  { path: '/list-your-fleet', element: <Chunk><SellerRegisterPage /></Chunk> },
  {
    path: '/vendor',
    element: (
      <ProtectedRoute>
        <RequireRole roles={['VENDOR_ADMIN', 'VENDOR_STAFF']}>
          <Chunk>
            <AdminShell />
          </Chunk>
        </RequireRole>
      </ProtectedRoute>
    ),
    children: [
      { index: true, element: <Navigate to="dashboard" replace /> },
      { path: 'dashboard', element: <Chunk><VendorDashboardPage /></Chunk>, handle: { crumb: 'Seller Dashboard' } },
      {
        path: 'listings',
        element: (
          <RequirePermission permission={ROUTE_PERMISSIONS.vendorListings}>
            <Chunk><VendorListingsPage /></Chunk>
          </RequirePermission>
        ),
        handle: { crumb: 'Marketplace Listings' },
      },
      {
        path: 'rides',
        element: (
          <RequirePermission permission={ROUTE_PERMISSIONS.vendorListings}>
            <Chunk><VendorRidesPage /></Chunk>
          </RequirePermission>
        ),
        handle: { crumb: 'One-way Rides' },
      },
      {
        path: 'bookings',
        element: (
          <RequirePermission permission={ROUTE_PERMISSIONS.vendorBookings}>
            <Chunk><VendorBookingsPage /></Chunk>
          </RequirePermission>
        ),
        handle: { crumb: 'Booking Inbox' },
      },
      {
        path: 'bookings/:id',
        element: (
          <RequirePermission permission={ROUTE_PERMISSIONS.vendorBookings}>
            <Chunk><VendorBookingDetailPage /></Chunk>
          </RequirePermission>
        ),
        handle: { crumb: 'Booking Detail' },
      },
      {
        path: 'payouts',
        element: (
          <RequirePermission permission={ROUTE_PERMISSIONS.vendorSettlement}>
            <Chunk><VendorPortalPayoutsPage /></Chunk>
          </RequirePermission>
        ),
        handle: { crumb: 'Payouts & Statement' },
      },
      {
        path: 'disputes',
        element: (
          <RequirePermission permission={ROUTE_PERMISSIONS.vendorDisputes}>
            <Chunk><VendorDisputesPage /></Chunk>
          </RequirePermission>
        ),
        handle: { crumb: 'Disputes & Damage' },
      },
      {
        path: 'reviews',
        element: (
          <RequirePermission permission={ROUTE_PERMISSIONS.vendorReviews}>
            <Chunk><VendorReviewsPage /></Chunk>
          </RequirePermission>
        ),
        handle: { crumb: 'Customer Reviews' },
      },
      {
        path: 'profile',
        element: (
          <RequirePermission permission={ROUTE_PERMISSIONS.vendorProfile}>
            <Chunk><VendorProfilePage /></Chunk>
          </RequirePermission>
        ),
        handle: { crumb: 'Seller Profile & KYC' },
      },
    ],
  },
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
      { path: 'register', element: <PortalRegisterPage /> },
      { path: 'deliveries', element: <PortalGuard><PortalDeliveriesPage /></PortalGuard> },
      { path: 'rides', element: <PortalGuard><CustomerRideBookPage /></PortalGuard> },
      { path: 'rides/:rideId', element: <PortalGuard><CustomerRideDetailPage /></PortalGuard> },
      { path: 'quote', element: <PortalQuotePage /> },
      { path: 'book', element: <PortalGuard><PortalBookPage /></PortalGuard> },
      { path: 'dashboard', element: <PortalGuard><PortalDashboardPage /></PortalGuard> },
      { path: 'subscriptions', element: <PortalGuard><CustomerSubscriptionPage /></PortalGuard> },
      { path: 'contracts', element: <PortalGuard><PortalContractsPage /></PortalGuard> },
      { path: 'esign/:bookingId', element: <PortalGuard><CustomerESignPage /></PortalGuard> },
      { path: 'bookings', element: <PortalGuard><PortalBookingsPage /></PortalGuard> },
      { path: 'marketplace', element: <PortalGuard><PortalMarketplacePage /></PortalGuard> },
      { path: 'marketplace/analytics', element: <PortalGuard><PortalMarketplaceAnalyticsPage /></PortalGuard> },
      { path: 'marketplace/saved-searches', element: <PortalGuard><PortalSavedSearchesPage /></PortalGuard> },
      { path: 'marketplace/:id', element: <PortalGuard><PortalMarketplaceBookingPage /></PortalGuard> },
      { path: 'bookings/:id', element: <PortalGuard><PortalBookingDetailPage /></PortalGuard> },
      { path: 'bookings/:id/handover', element: <PortalGuard><PortalHandoverPage /></PortalGuard> },
      { path: 'handover', element: <PortalGuard><PortalHandoverPage /></PortalGuard> },
      { path: 'payments', element: <PortalGuard><PortalPaymentsPage /></PortalGuard> },
      { path: 'invoices', element: <PortalGuard><PortalInvoicesPage /></PortalGuard> },
      { path: 'rewards', element: <PortalGuard><PortalRewardsPage /></PortalGuard> },
      { path: 'savings', element: <PortalGuard><PortalSavingsPage /></PortalGuard> },
      { path: 'referrals', element: <PortalGuard><PortalReferralsPage /></PortalGuard> },
      { path: 'offers', element: <PortalGuard><PortalOffersPage /></PortalGuard> },
      { path: 'reviews', element: <PortalGuard><PortalReviewsPage /></PortalGuard> },
      { path: 'profile', element: <PortalGuard><PortalProfilePage /></PortalGuard> },
      { path: 'support', element: <PortalGuard><PortalSupportPage /></PortalGuard> },
      { path: 'privacy', element: <PortalGuard><PortalPrivacyPage /></PortalGuard> },
      { path: 'payment-methods', element: <PortalGuard><PortalPaymentMethodsPage /></PortalGuard> },
    ],
  },
  {
    path: '/driver',
    element: (
      <ProtectedRoute>
        <RequireRole roles={['DRIVER', 'TENANT_ADMIN', 'SUPERADMIN', 'Admin']}>
          <DriverShell />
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
      { path: 'profile', element: <DriverProfilePage />, handle: { crumb: 'Driver Dossier & Profile' } },
      { path: 'notifications', element: <NotificationsPage />, handle: { crumb: 'Duty Alerts & Notifications' } },
    ],
  },
  {
    path: '/',
    element: <PublicLayout />,
    children: [
      { index: true, element: <PublicHomePage /> },
      { path: 'services', element: <PublicServicesPage /> },
      { path: 'fleet', element: <PublicFleetPage /> },
      { path: 'marketplace', element: <PublicChunk><PublicMarketplacePage /></PublicChunk> },
      { path: 't/:slug/marketplace', element: <PublicChunk><PublicMarketplacePage /></PublicChunk> },
      { path: 'marketplace/review', element: <PublicChunk><PublicMarketplaceReviewPage /></PublicChunk> },
      { path: 'marketplace/dispute', element: <PublicChunk><PublicMarketplaceDisputePage /></PublicChunk> },
      { path: 'marketplace/booking', element: <PublicChunk><PublicMarketplaceBookingPage /></PublicChunk> },
      { path: 'marketplace/rides/:id', element: <PublicChunk><PublicMarketplaceRidePage /></PublicChunk> },
      { path: 't/:slug/marketplace/rides/:id', element: <PublicChunk><PublicMarketplaceRidePage /></PublicChunk> },
      { path: 'marketplace/:id', element: <PublicChunk><PublicMarketplaceListingPage /></PublicChunk> },
      { path: 't/:slug/marketplace/:id', element: <PublicChunk><PublicMarketplaceListingPage /></PublicChunk> },
      { path: 'fleet/:id', element: <PublicChunk><PublicFleetDetailPage /></PublicChunk> },
      { path: 'delivery', element: <PublicChunk><PublicDeliveryBookingPage /></PublicChunk> },
      { path: 't/:slug/delivery', element: <PublicChunk><PublicDeliveryBookingPage /></PublicChunk> },
      { path: 'delivery/track/:token', element: <PublicChunk><PublicDeliveryTrackingPage /></PublicChunk> },
      { path: 'rides/track/:token', element: <PublicChunk><PublicRideTrackingPage /></PublicChunk> },
      { path: 'book', element: <PublicBookingPage /> },
      { path: 'book/recover', element: <PublicGuestRecoveryPage /> },
      { path: 'book/track/:id', element: <PublicTrackingPage /> },
      { path: 'book/relay/:legId', element: <PublicRelayTrackingPage /> },
      { path: 'pricing', element: <PublicPricingPage /> },
      { path: 'about', element: <PublicAboutPage /> },
      { path: 'contact', element: <PublicContactPage /> },
      { path: 'faq', element: <PublicFaqPage /> },
      { path: 'saas', element: <PublicChunk><PublicSaasPage /></PublicChunk> },
      { path: 'caas', element: <PublicChunk><PublicCaasPage /></PublicChunk> },
      { path: 'subscriptions', element: <Navigate to="/caas" replace /> },
      { path: 'blog', element: <PublicChunk><PublicBlogPage /></PublicChunk> },
      { path: 'blog/:slug', element: <PublicChunk><PublicBlogPostPage /></PublicChunk> },
      {
        path: 'privacy-policy',
        element: <PublicChunk><PublicLegalPage slug="privacy-policy" /></PublicChunk>,
      },
      {
        path: 'terms-and-conditions',
        element: <PublicChunk><PublicLegalPage slug="terms-and-conditions" /></PublicChunk>,
      },
      {
        path: 'refund-cancellation-policy',
        element: <PublicChunk><PublicLegalPage slug="refund-cancellation-policy" /></PublicChunk>,
      },
      {
        path: 'data-protection-policy',
        element: <PublicChunk><PublicLegalPage slug="data-protection-policy" /></PublicChunk>,
      },
      {
        path: 'cookie-policy',
        element: <PublicChunk><PublicLegalPage slug="cookie-policy" /></PublicChunk>,
      },
    ],
  },
  { path: '*', element: <NotFoundPage /> },
  ],
);
