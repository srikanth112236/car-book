import * as common from './common.dto';
import * as delivery from './delivery.dto';
import * as rider from './rider.dto';
import * as admin from './admin.dto';
import * as response from './response.dto';
import * as rewards from './rewards.dto';

export type DeliveryDtoClass = new (...args: never[]) => unknown;

function pickDtoClasses(moduleExports: Record<string, unknown>): Record<string, DeliveryDtoClass> {
  const out: Record<string, DeliveryDtoClass> = {};
  for (const [name, value] of Object.entries(moduleExports)) {
    if (typeof value === 'function' && /^[A-Z][A-Za-z0-9]*$/.test(name)) {
      out[name] = value as DeliveryDtoClass;
    }
  }
  return out;
}

/** Every DTO name referenced by the route manifest must resolve here. */
export const DELIVERY_DTO_REGISTRY: Record<string, DeliveryDtoClass> = {
  ...pickDtoClasses(common as Record<string, unknown>),
  ...pickDtoClasses(delivery as Record<string, unknown>),
  ...pickDtoClasses(rider as Record<string, unknown>),
  ...pickDtoClasses(admin as Record<string, unknown>),
  ...pickDtoClasses(response as Record<string, unknown>),
  ...pickDtoClasses(rewards as Record<string, unknown>),
};

/** Array properties whose element DTO cannot be inferred from design:type. */
export const DELIVERY_ARRAY_ITEM_OVERRIDES: Record<string, string> = {
  'DeliveryServiceabilityResponseDto.eligibleVehicleClasses': 'string',
  'DeliveryCustomerBookingListDto.items': 'DeliveryCustomerBookingDto',
  'DeliveryCustomerBookingDto.timeline': 'object',
  'RiderMilestonesDto.milestones': 'RiderMilestoneDto',
  'DeliveryTrackResponseDto.timeline': 'DeliveryTrackEventDto',
  'DeliveryRoutePolylineDto.points': 'GeoPointDto',
  'DeliveryTrackPollResponseDto.events': 'DeliveryRealtimeEnvelopeDto',
  'DeliveryQuoteResponseDto.lineItems': 'LineItemDto',
  'DeliveryQuoteResponseDto.cancellationSchedule': 'DeliveryCancellationRuleDto',
  'DeliveryPricingRuleUpsertDto.weightSlabs': 'WeightSlabDto',
  'DeliveryPricingRuleUpsertDto.volumeSlabs': 'WeightSlabDto',
  'DeliveryPricingRuleUpsertDto.cancellationPolicy': 'DeliveryCancellationRuleDto',
  'DeliverySlotCreateDto.vehicleClasses': 'string',
  'RiderPlanDto.vehicleClasses': 'string',
  'RiderPlanUpsertDto.vehicleClasses': 'string',
  'ServiceZoneCreateDto.vehicleClasses': 'string',
  'ServiceZoneUpdateDto.vehicleClasses': 'string',
  'ServiceZoneDto.vehicleClasses': 'string',
  'RiderMeDto.availableZones': 'RiderZoneOptionDto',
  'RiderZoneOptionDto.pincodes': 'string',
  'RiderZoneOptionDto.vehicleClasses': 'string',
  'RiderChatThreadDto.messages': 'object',
  'DeliveryJobDetailDto.timeline': 'object',
  'DeliveryJobDetailDto.offers': 'object',
  'DeliveryJobDetailDto.proof': 'object',
  'DeliveryCandidateListDto.eligible': 'object',
  'DeliveryCandidateListDto.waveFiltered': 'object',
  'DeliveryCandidateListDto.excluded': 'object',
  'DeliveryCandidateListDto.priorOffers': 'object',
  'DeliveryRedispatchResultDto.dispatchedOffers': 'object',
  'DeliveryRedispatchResultDto.activeOffers': 'object',
  'DeliveryRedispatchResultDto.expiredOffers': 'object',
  'DeliveryRedispatchResultDto.cancelledOffers': 'object',
  'DeliveryRedispatchResultDto.alreadyOffered': 'object',
  'DeliveryRedispatchResultDto.adminExcluded': 'object',
  'DeliveryRedispatchResultDto.excluded': 'object',
  'DeliveryRedispatchResultDto.backhaulExcluded': 'object',
  'DeliveryOpsLiveDto.onlineRiders': 'object',
  'DeliveryOpsLiveDto.pendingJobs': 'object',
  'DeliveryOpsLiveDto.staleGpsAlerts': 'object',
  'DeliveryOpsLiveDto.zoneHeatmap': 'object',
  'AdminRiderDetailDto.documents': 'object',
  'AdminRiderDetailDto.vehicles': 'object',
  'AdminRiderDetailDto.subscriptions': 'object',
  'AdminRiderDetailDto.devices': 'object',
  'AdminRiderDetailDto.penalties': 'object',
  'AdminRiderSummaryDto.zoneIds': 'string',
  'AdminRiderDetailDto.vehicleClasses': 'string',
  'AdminRiderDetailDto.zoneIds': 'string',
  'RiderPayoutBatchDto.items': 'object',
  'RiderPenaltyDto.evidenceRefs': 'string',
  'RiderPenaltyDto.appealEvidenceRefs': 'string',
  'RiderPayoutReconciliationDto.mismatches': 'string',
  'CodVarianceReportDto.riders': 'object',
  'CodVarianceReportDto.collections': 'object',
  'CodVarianceReportDto.remittances': 'object',
  'RtoCaseDto.attempts': 'object',
  'RtoCaseDto.timeline': 'object',
  'RtoActionAckDto.attempts': 'object',
  'DeliveryDisputeViewDto.evidence': 'object',
  'DeliveryDisputeViewDto.timeline': 'object',
  'FraudRiskEventDto.riskFlags': 'string',
  'FraudRiskEventDto.reasons': 'string',
  'DeliveryObservabilityRunbookDto.steps': 'string',
  'DeliveryObservabilityDto.slos': 'DeliverySloStatusDto',
  'DeliveryObservabilityDto.alerts': 'DeliveryAlertDto',
  'DeliveryObservabilityDto.runbooks': 'DeliveryObservabilityRunbookDto',
  'DeliveryObservabilityDto.traces': 'DeliveryTraceSpanDto',
  'CommissionSlabConfigDto.slabs': 'CommissionSlabTierDto',
  'CommissionSlabConfigCreateDto.slabs': 'CommissionSlabTierDto',
  'SuperadminCommissionSlabConfigCreateDto.slabs': 'CommissionSlabTierDto',
  'RewardSimulationDto.rules': 'RewardSimulationRuleDto',
  'RewardGrantListDto.items': 'RewardGrantDto',
  'SuperadminRewardBudgetOverviewDto.companies': 'SuperadminRewardBudgetCompanyDto',
  'FreeDayWalletDto.availableCredits': 'FreeDayCreditDto',
  'FreeDayWalletDto.activations': 'FreeDayActivationDto',
  'FreeDayWalletDto.history': 'FreeDayCreditDto',
  'RiderCommissionCurrentDto.slabs': 'RiderCommissionSlabTierDto',
  'RiderRewardsSnapshotDto.rules': 'RiderRewardRuleProgressDto',
  'RiderRewardsSnapshotDto.nextTargets': 'RiderRewardRuleProgressDto',
  'RiderRewardsSnapshotDto.recentGrants': 'RewardGrantDto',
};

export function resolveDtoClass(name: string): DeliveryDtoClass | undefined {
  const clean = name.endsWith('[]') ? name.slice(0, -2) : name;
  return DELIVERY_DTO_REGISTRY[clean];
}
