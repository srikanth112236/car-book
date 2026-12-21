import { RIDE_PAYMENT_MODES } from '../contracts/ride-domain';

/** Shared types for pure ride-creation rules (kept separate to avoid cycles). */

export { RIDE_PAYMENT_MODES };

export type RidePaymentMode = (typeof RIDE_PAYMENT_MODES)[number];

export interface RideZoneLike {
  zoneId: string;
  active?: boolean;
  enabledVehicleClasses?: string[];
  paymentMethods?: string[];
  permitFlags?: Record<string, boolean>;
  launchConfig?: Record<string, any>;
  cancellationPolicy?: Record<string, any>;
  maxRoadKm?: number;
  tier?: string;
}

export { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
