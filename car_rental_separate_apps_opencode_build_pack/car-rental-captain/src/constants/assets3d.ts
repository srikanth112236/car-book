import type { ImageProps } from 'expo-image';

type AssetSource = NonNullable<ImageProps['source']>;

/**
 * Central typed 3D asset registry for car-rental-captain.
 *
 * Phase 1 only requires assets already present on disk so Metro & TypeScript
 * stay green. Phases 2-5 populate dedicated Style C/A/B/E/D .jpg renders:
 * - Phase 2 (Vehicles, Style C): mob_vehicle_{scooty|bike_lite|bike|e_auto|auto|cab_economy|cab_mini|cab_prime|cab_suv}_light.jpg
 * - Phase 4 (Mascot, Style A):   cap_mascot_{online_helmet|waiting_chai|offer_alert|trophy|kyc_check|rto_return|break_coffee|shield_ok}_light.jpg
 * - Phase 5 (Utility, B+E+D):    shared_icon_{wallet_dark|upi_light|refund_light|sos_dark|calendar_light|support_light|rain_surge_light}.jpg,
 *                                cap_icon_{heatmap_fire_dark|training_cap_light|payout_vault_dark|garage_wrench_light|streak_flame_dark|inbox_bell_light}.jpg
 */

export type Vehicle3DKey =
  | 'SCOOTY'
  | 'BIKE_LITE'
  | 'BIKE'
  | 'E_AUTO'
  | 'AUTO'
  | 'CAB_ECONOMY'
  | 'CAB_MINI'
  | 'CAB_PRIME'
  | 'CAB_SUV';

export type Parcel3DKey = 'boxStack' | 'confirmedMascot' | 'emptyParcel';

export type Service3DKey = 'parcel' | 'pinMap';

export type CaptainMascotKey =
  | 'onlineHelmet'
  | 'waitingChai'
  | 'offerAlert'
  | 'trophy'
  | 'kycCheck'
  | 'rtoReturn'
  | 'breakCoffee'
  | 'shieldOk';

export type UtilityIcon3DKey =
  | 'wallet'
  | 'upi'
  | 'refund'
  | 'sos'
  | 'calendar'
  | 'support'
  | 'rainSurge'
  | 'heatmapFire'
  | 'trainingCap'
  | 'payoutVault'
  | 'garageWrench'
  | 'streakFlame'
  | 'inboxBell';

export const VEHICLE_3D_ASSETS: Record<Vehicle3DKey, AssetSource> = {
  SCOOTY: require('../../assets/vehicles/mob_vehicle_scooty_light.jpg'),
  BIKE_LITE: require('../../assets/vehicles/mob_vehicle_bike_lite_light.jpg'),
  BIKE: require('../../assets/vehicles/mob_vehicle_bike_light.jpg'),
  E_AUTO: require('../../assets/vehicles/mob_vehicle_e_auto_light.jpg'),
  AUTO: require('../../assets/vehicles/mob_vehicle_auto_light.jpg'),
  CAB_ECONOMY: require('../../assets/vehicles/mob_vehicle_cab_economy_light.jpg'),
  CAB_MINI: require('../../assets/vehicles/mob_vehicle_cab_mini_light.jpg'),
  CAB_PRIME: require('../../assets/vehicles/mob_vehicle_cab_prime_light.jpg'),
  CAB_SUV: require('../../assets/vehicles/mob_vehicle_cab_suv_light.jpg'),
};

export const PARCEL_3D_ASSETS: Record<Parcel3DKey, AssetSource> = {
  boxStack: require('../../assets/parcel/box-stack-3d.jpg'),
  confirmedMascot: require('../../assets/parcel/confirmed-mascot-3d.jpg'),
  emptyParcel: require('../../assets/parcel/empty-parcel-3d.jpg'),
};

export const SERVICE_3D_ASSETS: Record<Service3DKey, AssetSource> = {
  parcel: require('../../assets/services/parcel.jpg'),
  pinMap: require('../../assets/services/pin-map.jpg'),
};

export const CAPTAIN_MASCOT_3D_ASSETS: Record<
  CaptainMascotKey,
  AssetSource
> = {
  onlineHelmet: require('../../assets/mascot/cap_mascot_online_helmet_light.jpg'),
  waitingChai: require('../../assets/mascot/cap_mascot_waiting_chai_light.jpg'),
  offerAlert: require('../../assets/mascot/cap_mascot_offer_alert_light.jpg'),
  trophy: require('../../assets/mascot/cap_mascot_trophy_light.jpg'),
  kycCheck: require('../../assets/mascot/cap_mascot_kyc_check_light.jpg'),
  rtoReturn: require('../../assets/mascot/cap_mascot_rto_return_light.jpg'),
  breakCoffee: require('../../assets/mascot/cap_mascot_break_coffee_light.jpg'),
  shieldOk: require('../../assets/mascot/cap_mascot_shield_ok_light.jpg'),
};

export const UTILITY_ICON_3D_ASSETS: Record<
  UtilityIcon3DKey,
  AssetSource
> = {
  wallet: require('../../assets/utility/shared_icon_wallet_dark.jpg'),
  upi: require('../../assets/utility/shared_icon_upi_light.jpg'),
  refund: require('../../assets/utility/shared_icon_refund_light.jpg'),
  sos: require('../../assets/utility/shared_icon_sos_dark.jpg'),
  calendar: require('../../assets/utility/shared_icon_calendar_light.jpg'),
  support: require('../../assets/utility/shared_icon_support_light.jpg'),
  rainSurge: require('../../assets/utility/shared_icon_rain_surge_light.jpg'),
  heatmapFire: require('../../assets/utility/cap_icon_heatmap_fire_dark.jpg'),
  trainingCap: require('../../assets/utility/cap_icon_training_cap_light.jpg'),
  payoutVault: require('../../assets/utility/cap_icon_payout_vault_dark.jpg'),
  garageWrench: require('../../assets/utility/cap_icon_garage_wrench_light.jpg'),
  streakFlame: require('../../assets/utility/cap_icon_streak_flame_dark.jpg'),
  inboxBell: require('../../assets/utility/cap_icon_inbox_bell_light.jpg'),
};

export type Bonus3DKey =
  | 'cabSedan'
  | 'bikeTaxi'
  | 'deliveryVan'
  | 'emptyState'
  | 'paymentSuccess'
  | 'noInternet'
  | 'starRatingGroup'
  | 'mapNavigation'
  | 'welcomeSalute'
  | 'loadingLoop'
  | 'onboardingCashless'
  | 'kycSelfieCamera'
  | 'payoutSuccess';

export const BONUS_3D_ASSETS: Record<Bonus3DKey, AssetSource> = {
  cabSedan: require('../../assets/vehicles/mob_vehicle_cab_sedan_light.jpg'),
  bikeTaxi: require('../../assets/vehicles/mob_vehicle_bike_taxi_light.jpg'),
  deliveryVan: require('../../assets/vehicles/mob_vehicle_delivery_van_light.jpg'),
  emptyState: require('../../assets/utility/shared_icon_empty_state_light.jpg'),
  paymentSuccess: require('../../assets/utility/shared_icon_payment_success_light.jpg'),
  noInternet: require('../../assets/utility/shared_icon_no_internet_light.jpg'),
  starRatingGroup: require('../../assets/utility/shared_icon_star_rating_group_light.jpg'),
  mapNavigation: require('../../assets/mascot/cap_mascot_map_navigation_light.jpg'),
  welcomeSalute: require('../../assets/mascot/cap_mascot_welcome_salute_light.jpg'),
  loadingLoop: require('../../assets/loaders/app_loading_spinner_loop_3d.jpg'),
  onboardingCashless: require('../../assets/onboarding/onboarding_slide_3_cashless_payout_3d.jpg'),
  kycSelfieCamera: require('../../assets/kyc/cap_kyc_selfie_camera_3d.jpg'),
  payoutSuccess: require('../../assets/earnings/cap_earnings_payout_success_3d.jpg'),
};

export const ASSETS_3D = {
  vehicles: VEHICLE_3D_ASSETS,
  parcel: PARCEL_3D_ASSETS,
  services: SERVICE_3D_ASSETS,
  mascot: CAPTAIN_MASCOT_3D_ASSETS,
  utility: UTILITY_ICON_3D_ASSETS,
  bonus: BONUS_3D_ASSETS,
} as const;

export function getVehicle3DAsset(
  vehicleClass: Vehicle3DKey,
): AssetSource {
  return VEHICLE_3D_ASSETS[vehicleClass];
}
