import * as common from './common.dto';
import * as ride from './ride.dto';
import * as riderRide from './rider-ride.dto';
import * as rideAdvance from './ride-advance.dto';
import * as rideSupport from './ride-support.dto';
import * as rideLoyalty from './ride-loyalty.dto';
import * as rideEngagement from './ride-engagement.dto';
import * as adminRide from './admin-ride.dto';

export type RideDtoClass = new (...args: never[]) => unknown;

function pickDtoClasses(moduleExports: Record<string, unknown>): Record<string, RideDtoClass> {
  const out: Record<string, RideDtoClass> = {};
  for (const [name, value] of Object.entries(moduleExports)) {
    if (typeof value === 'function' && /^[A-Z][A-Za-z0-9]*$/.test(name)) {
      out[name] = value as RideDtoClass;
    }
  }
  return out;
}

/** Every DTO name referenced by the route manifest must resolve here. */
export const RIDE_DTO_REGISTRY: Record<string, RideDtoClass> = {
  ...pickDtoClasses(common as Record<string, unknown>),
  ...pickDtoClasses(ride as Record<string, unknown>),
  ...pickDtoClasses(riderRide as Record<string, unknown>),
  ...pickDtoClasses(rideAdvance as Record<string, unknown>),
  ...pickDtoClasses(rideSupport as Record<string, unknown>),
  ...pickDtoClasses(rideLoyalty as Record<string, unknown>),
  ...pickDtoClasses(rideEngagement as Record<string, unknown>),
  ...pickDtoClasses(adminRide as Record<string, unknown>),
};

/** Array properties whose element DTO cannot be inferred from design:type. */
export const RIDE_ARRAY_ITEM_OVERRIDES: Record<string, string> = {
  'RideServiceabilityResponseDto.enabledVehicleClasses': 'string',
  'RideServiceabilityResponseDto.classes': 'object',
  'RideQuoteResponseDto.allowedPaymentModes': 'string',
  'RideRateRequestDto.tags': 'string',
  'RideDisputeRequestDto.evidenceRefs': 'string',
  'RideZoneDto.pincodes': 'string',
  'RideZoneDto.enabledVehicleClasses': 'string',
  'RideZoneDto.paymentMethods': 'string',
  'RideZoneUpsertDto.pincodes': 'string',
  'RideZoneUpsertDto.enabledVehicleClasses': 'string',
  'RideZoneUpsertDto.paymentMethods': 'string',
  'RideLiveOpsSnapshotDto.activeRides': 'object',
  'RideLiveOpsSnapshotDto.staleLocationRiderIds': 'string',
  'RideDetailDto.offers': 'object',
  'RideDetailDto.assignments': 'object',
  'RideDetailDto.ledgerEntries': 'RiderLedgerEntryDto',
  'RideTrackResponseDto.timeline': 'object',
  'RiderFinanceSummaryDto.commissionSlabs': 'object',
  'RiderLinkedAccountDto.blockers': 'string',
  'RideTrackPollResponseDto.events': 'RideRealtimeEnvelopeDto',
  'RidePaymentStatusDto.paymentModeAvailability': 'RidePaymentModeAvailabilityDto',
  'RidePaymentFailureGuidanceDto.recommendedActions': 'string',
  'RideProviderSettlementReportImportDto.entries': 'RideProviderSettlementReportEntryInputDto',
  'RideBankCreditImportDto.entries': 'RideBankCreditEntryInputDto',
  'RideSettlementDailyReconciliationDto.variances': 'RideSettlementVarianceDto',
  'RideSettlementDailyReconciliationDto.rows': 'object',
  'RideSettlementDailyReconciliationDto.exceptions': 'RideSettlementExceptionDto',
  'RideLaunchGateDto.blockers': 'string',
  'RideManualPayoutBatchCreateDto.riderIds': 'string',
  'RideManualPayoutBatchDto.items': 'RideManualPayoutBatchItemDto',
  'RideDto.lineItems': 'RideFareLineItemDto',
  'RideDto.ratingTags': 'string',
  'RideChatThreadDto.messages': 'RideChatMessageDto',
  'RidePreferencesDto.tags': 'string',
  'RidePreferencesUpdateDto.tags': 'string',
  'RideSmoothDriverSignalRequestDto.signals': 'RideSmoothDriverSignalItemDto',
  'RiderDemandHeatmapDto.cells': 'RiderDemandHeatmapCellDto',
  'RiderDemandHeatmapCellDto.polygon': 'RiderDemandHeatmapPointDto',
  'RideQuoteResponseDto.savingsLines': 'RideSavingsLineDto',
  'RideDto.savingsLines': 'RideSavingsLineDto',
  'RideReceiptDto.savingsLines': 'RideSavingsLineDto',
  'RideCustomerCashbackWalletDto.redemptions': 'RideCustomerCashbackRedemptionDto',
  'RideCustomerRewardsDto.tiers': 'RideCustomerCashbackTierDto',
  'RideCustomerCashbackHistoryDto.items': 'RideCustomerCashbackWalletDto',
  'RidePayoutListDto.items': 'RidePayoutRequestDto',
  'RidePayoutListDto.blockers': 'string',
  'RideStatementDto.entries': 'RideStatementEntryDto',
  'RideReferralSummaryDto.events': 'RideReferralEventDto',
  'RiderDemandHeatmapDto.zoneSummaries': 'RideHeatmapZoneSummaryDto',
  'RideShiftPlanDto.windows': 'RideShiftWindowDto',
  'RideShiftSuggestionsDto.suggestions': 'RideShiftSuggestionDto',
  'RideAdvanceDto.installments': 'RideAdvanceInstallmentDto',
  'RideAdvanceDto.repayments': 'RideAdvanceRepaymentDto',
  'RideAdvanceDto.disclosures': 'RideAdvanceDisclosureDto',
  'RideAdvanceOverviewDto.blockers': 'string',
  'RideAdvanceOverviewDto.disclosures': 'RideAdvanceDisclosureDto',
  'RideAdvanceOverviewDto.advances': 'RideAdvanceDto',
  'RideSupportTicketDto.messages': 'RideSupportMessageDto',
  'RideSupportTicketDto.events': 'RideSupportEventDto',
  'RideSupportMessageDto.attachments': 'RideSupportAttachmentDto',
  'RideSupportCreateTicketRequestDto.attachments': 'RideSupportAttachmentUploadDto',
  'RideSupportMessageRequestDto.attachments': 'RideSupportAttachmentUploadDto',
  'RideSupportMetricsDto.byCategory': 'RideSupportCategoryMetricDto',
  'RideSupportMetricsDto.byTenant': 'RideSupportTenantMetricDto',
  'RideLoyaltySnapshotDto.perks': 'RideLoyaltyPerkDto',
  'RideLoyaltySnapshotDto.badges': 'RideLoyaltyBadgeDto',
  'RideLoyaltySnapshotDto.grants': 'RideLoyaltyGrantDto',
  'RideScheduleResponseDto.repeatDays': 'string',
  'InAppNotificationListDto.items': 'InAppNotificationItemDto',
  'EngagementMetricsDto.byTemplate': 'EngagementTemplateMetricDto',
  'EngagementMetricsDto.daily': 'EngagementDailyMetricDto',
};

/** Raw gateway payload schemas (open object by design; raw body is verified before parsing). */
export const RIDE_RAW_WEBHOOK_DTOS = new Set(['RidePaymentWebhookDto', 'RideSettlementWebhookDto']);

export function resolveRideDtoClass(name: string): RideDtoClass | undefined {
  const clean = name.endsWith('[]') ? name.slice(0, -2) : name;
  return RIDE_DTO_REGISTRY[clean];
}
