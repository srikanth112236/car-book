import type { ImageProps } from 'expo-image';

type AssetSource = NonNullable<ImageProps['source']>;

/**
 * Central typed 3D asset registry for car-rental-mobile.
 *
 * Phase 1 only requires assets already present on disk so Metro & TypeScript
 * stay green. Phases 2-5 populate dedicated Style C/A/B/E/D .jpg renders:
 * - Phase 2 (Vehicles, Style C): mob_vehicle_{scooty|bike_lite|bike|e_auto|auto|cab_economy|cab_mini|cab_prime|cab_suv}_light.jpg
 * - Phase 3 (Mascot, Style A):   mob_mascot_{searching|arrived|transit|empty|rating|location|chat|rain_surge|referral}_light.jpg
 * - Phase 5 (Utility, B+E+D):    shared_icon_{wallet_dark|upi_light|refund_light|sos_dark|calendar_light|support_light|rain_surge_light}.jpg,
 *                                mob_icon_{ride_pass_dark|gift_light}.jpg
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

export type Parcel3DKey =
  | 'boxStack'
  | 'boxPin'
  | 'confirmedMascot'
  | 'emptyParcel';

export type Service3DKey =
  | 'parcel'
  | 'multistop'
  | 'pass'
  | 'pinMap'
  | 'schedule';

export type CustomerMascotKey =
  | 'searching'
  | 'arrived'
  | 'transit'
  | 'empty'
  | 'rating'
  | 'location'
  | 'chat'
  | 'rainSurge'
  | 'referral';

export type UtilityIcon3DKey =
  | 'wallet'
  | 'upi'
  | 'refund'
  | 'sos'
  | 'ridePass'
  | 'gift'
  | 'calendar'
  | 'support'
  | 'rainSurge';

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
  boxPin: require('../../assets/parcel/box-pin-3d.jpg'),
  confirmedMascot: require('../../assets/parcel/confirmed-mascot-3d.jpg'),
  emptyParcel: require('../../assets/parcel/empty-parcel-3d.jpg'),
};

export const SERVICE_3D_ASSETS: Record<Service3DKey, AssetSource> = {
  parcel: require('../../assets/services/parcel.jpg'),
  multistop: require('../../assets/services/multistop.jpg'),
  pass: require('../../assets/services/pass.jpg'),
  pinMap: require('../../assets/services/pin-map.jpg'),
  schedule: require('../../assets/services/schedule.jpg'),
};

export const CUSTOMER_MASCOT_3D_ASSETS: Record<
  CustomerMascotKey,
  AssetSource
> = {
  searching: require('../../assets/mascot/mob_mascot_searching_light.jpg'),
  arrived: require('../../assets/mascot/mob_mascot_arrived_light.jpg'),
  transit: require('../../assets/mascot/mob_mascot_transit_light.jpg'),
  empty: require('../../assets/mascot/mob_mascot_empty_light.jpg'),
  rating: require('../../assets/mascot/mob_mascot_rating_light.jpg'),
  location: require('../../assets/mascot/mob_mascot_location_light.jpg'),
  chat: require('../../assets/mascot/mob_mascot_chat_light.jpg'),
  rainSurge: require('../../assets/mascot/mob_mascot_rain_surge_light.jpg'),
  referral: require('../../assets/mascot/mob_mascot_referral_light.jpg'),
};

export const UTILITY_ICON_3D_ASSETS: Record<
  UtilityIcon3DKey,
  AssetSource
> = {
  wallet: require('../../assets/utility/shared_icon_wallet_dark.jpg'),
  upi: require('../../assets/utility/shared_icon_upi_light.jpg'),
  refund: require('../../assets/utility/shared_icon_refund_light.jpg'),
  sos: require('../../assets/utility/shared_icon_sos_dark.jpg'),
  ridePass: require('../../assets/utility/mob_icon_ride_pass_dark.jpg'),
  gift: require('../../assets/utility/mob_icon_gift_light.jpg'),
  calendar: require('../../assets/utility/shared_icon_calendar_light.jpg'),
  support: require('../../assets/utility/shared_icon_support_light.jpg'),
  rainSurge: require('../../assets/utility/shared_icon_rain_surge_light.jpg'),
};

export type Bonus3DKey =
  | 'cabSedan'
  | 'bikeTaxi'
  | 'deliveryVan'
  | 'emptyState'
  | 'paymentSuccess'
  | 'noInternet'
  | 'starRatingGroup'
  | 'thumbsUp'
  | 'splashHero'
  | 'loadingLoop'
  | 'onboardingBookRide'
  | 'onboardingSafetyEscort'
  | 'onboardingCashless'
  | 'driverApproaching'
  | 'noDriversFound'
  | 'receiptInvoice';

export const BONUS_3D_ASSETS: Record<Bonus3DKey, AssetSource> = {
  cabSedan: require('../../assets/vehicles/mob_vehicle_cab_sedan_light.jpg'),
  bikeTaxi: require('../../assets/vehicles/mob_vehicle_bike_taxi_light.jpg'),
  deliveryVan: require('../../assets/vehicles/mob_vehicle_delivery_van_light.jpg'),
  emptyState: require('../../assets/utility/shared_icon_empty_state_light.jpg'),
  paymentSuccess: require('../../assets/utility/shared_icon_payment_success_light.jpg'),
  noInternet: require('../../assets/utility/shared_icon_no_internet_light.jpg'),
  starRatingGroup: require('../../assets/utility/shared_icon_star_rating_group_light.jpg'),
  thumbsUp: require('../../assets/mascot/mob_mascot_thumbs_up_light.jpg'),
  splashHero: require('../../assets/splash/app_splash_hero_logo_3d.jpg'),
  loadingLoop: require('../../assets/loaders/app_loading_spinner_loop_3d.jpg'),
  onboardingBookRide: require('../../assets/onboarding/onboarding_slide_1_book_ride_3d.jpg'),
  onboardingSafetyEscort: require('../../assets/onboarding/onboarding_slide_2_safety_escort_3d.jpg'),
  onboardingCashless: require('../../assets/onboarding/onboarding_slide_3_cashless_payout_3d.jpg'),
  driverApproaching: require('../../assets/tracking/live_tracking_driver_approaching_3d.jpg'),
  noDriversFound: require('../../assets/states/state_no_drivers_found_3d.jpg'),
  receiptInvoice: require('../../assets/receipt/booking_receipt_invoice_3d.jpg'),
};

export const ASSETS_3D = {
  vehicles: VEHICLE_3D_ASSETS,
  parcel: PARCEL_3D_ASSETS,
  services: SERVICE_3D_ASSETS,
  mascot: CUSTOMER_MASCOT_3D_ASSETS,
  utility: UTILITY_ICON_3D_ASSETS,
  bonus: BONUS_3D_ASSETS,
} as const;

export function getVehicle3DAsset(
  vehicleClass: Vehicle3DKey,
): AssetSource {
  return VEHICLE_3D_ASSETS[vehicleClass];
}
