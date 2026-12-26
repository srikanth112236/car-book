/**
 * TEMPORARY __DEV__ mock active ride for testing the Captain Active Ride UI.
 * Delete this file and remove its imports from active-ride.tsx and CaptainMapHeader.tsx once done.
 */
export type PreviewRideStatus =
  | 'en_route_pickup'
  | 'arrived_pickup'
  | 'in_progress'
  | 'arrived_drop'
  | 'payment_pending';

export const PREVIEW_STAGES: { id: PreviewRideStatus; label: string }[] = [
  { id: 'en_route_pickup', label: 'Pickup' },
  { id: 'arrived_pickup', label: 'Start OTP' },
  { id: 'in_progress', label: 'On Trip' },
  { id: 'arrived_drop', label: 'Drop OTP' },
  { id: 'payment_pending', label: 'Pay' },
];

export const MOCK_ACTIVE_RIDE = {
  rideId: 'demo-ride-99901',
  status: 'en_route_pickup' as PreviewRideStatus,
  eventSequence: 1,
  vehicleClass: 'CAB_PRIME',
  paymentMode: 'company_qr',
  paymentStatus: 'pending',
  splitFare: false,
  lockedFarePaise: 24800,
  distanceKm: 6.4,
  durationMin: 18,
  pickup: {
    lat: 12.9719,
    lng: 77.6412,
    addressLabel: 'Indiranagar 100ft Rd, Metro Gate 2',
    label: 'Indiranagar Metro',
  },
  drop: {
    lat: 12.9352,
    lng: 77.6245,
    addressLabel: 'Koramangala 4th Block, Sony Signal',
    label: 'Koramangala 4th Block',
  },
  stops: [],
  currentStopIndex: 0,
  stopEvents: [],
  rideType: 'standard',
  poolEnabled: true,
};
