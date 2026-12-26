import { useCallback, useEffect, useRef, useState } from 'react';
import type { SharedRideOffer } from './RideOfferCard';

const MOCK_TEMPLATES: Omit<SharedRideOffer, 'offerId' | 'rideId' | 'expiresAt' | 'isMock'>[] = [
  { vehicleClass: 'cab_mini', pickupAreaLabel: 'Indiranagar 100ft Rd', dropAreaLabel: 'Kempegowda Intl Airport', pickupDistanceKm: 1.1, tripDistanceKm: 34.2, estimatedDurationMin: 52, grossFarePaise: 92000, commissionBps: 1200, commissionPaise: 11040, netEarningsPaise: 80960, paymentMode: 'upi' },
  { vehicleClass: 'auto', pickupAreaLabel: 'Koramangala 4th Block', dropAreaLabel: 'HSR Layout BDA', pickupDistanceKm: 0.6, tripDistanceKm: 4.8, estimatedDurationMin: 14, grossFarePaise: 12500, commissionBps: 1000, commissionPaise: 1250, netEarningsPaise: 11250, paymentMode: 'cash' },
  { vehicleClass: 'bike', pickupAreaLabel: 'MG Road Metro', dropAreaLabel: 'Ulsoor Lake Gate 2', pickupDistanceKm: 0.4, tripDistanceKm: 3.1, estimatedDurationMin: 9, grossFarePaise: 6200, commissionBps: 1000, commissionPaise: 620, netEarningsPaise: 5580, paymentMode: 'online' },
  { vehicleClass: 'cab_prime', pickupAreaLabel: 'Whitefield ITPL', dropAreaLabel: 'Electronic City Ph 1', pickupDistanceKm: 1.8, tripDistanceKm: 21.6, estimatedDurationMin: 41, grossFarePaise: 61000, commissionBps: 1200, commissionPaise: 7320, netEarningsPaise: 53680, paymentMode: 'upi', rideType: 'rental', rentalSnapshot: { label: '2 hr / 20 km', includedHours: 2, includedKm: 20 } },
  { vehicleClass: 'auto', pickupAreaLabel: 'Jayanagar 4th Block', dropAreaLabel: 'JP Nagar Metro', pickupDistanceKm: 0.8, tripDistanceKm: 3.9, estimatedDurationMin: 12, grossFarePaise: 9800, commissionBps: 1000, commissionPaise: 980, netEarningsPaise: 8820, paymentMode: 'cash', combined: { parcel: { weightKg: 2.5, category: 'Documents' } } },
  { vehicleClass: 'cab_mini', pickupAreaLabel: 'Hebbal Flyover', dropAreaLabel: 'Manyata Tech Park', pickupDistanceKm: 1.3, tripDistanceKm: 5.4, estimatedDurationMin: 16, grossFarePaise: 16800, commissionBps: 1200, commissionPaise: 2016, netEarningsPaise: 14784, paymentMode: 'upi' },
  { vehicleClass: 'bike', pickupAreaLabel: 'BTM 2nd Stage', dropAreaLabel: 'Silk Board Junction', pickupDistanceKm: 0.5, tripDistanceKm: 2.6, estimatedDurationMin: 8, grossFarePaise: 5400, commissionBps: 1000, commissionPaise: 540, netEarningsPaise: 4860, paymentMode: 'cash' },
  { vehicleClass: 'cab_suv', pickupAreaLabel: 'Sadashivanagar', dropAreaLabel: 'Yeshwantpur Railway', pickupDistanceKm: 1.5, tripDistanceKm: 7.2, estimatedDurationMin: 20, grossFarePaise: 28500, commissionBps: 1200, commissionPaise: 3420, netEarningsPaise: 25080, paymentMode: 'online' },
  { vehicleClass: 'auto', pickupAreaLabel: 'Rajajinagar Orion', dropAreaLabel: 'Malleshwaram 8th Cross', pickupDistanceKm: 0.7, tripDistanceKm: 4.1, estimatedDurationMin: 13, grossFarePaise: 10500, commissionBps: 1000, commissionPaise: 1050, netEarningsPaise: 9450, paymentMode: 'upi' },
  { vehicleClass: 'cab_mini', pickupAreaLabel: 'Marathahalli Bridge', dropAreaLabel: 'Bellandur EcoSpace', pickupDistanceKm: 1.4, tripDistanceKm: 6.3, estimatedDurationMin: 19, grossFarePaise: 19200, commissionBps: 1200, commissionPaise: 2304, netEarningsPaise: 16896, paymentMode: 'cash' },
  { vehicleClass: 'bike', pickupAreaLabel: 'Domlur Inner Ring', dropAreaLabel: 'CV Raman Nagar', pickupDistanceKm: 0.9, tripDistanceKm: 4.5, estimatedDurationMin: 11, grossFarePaise: 7800, commissionBps: 1000, commissionPaise: 780, netEarningsPaise: 7020, paymentMode: 'upi' },
  { vehicleClass: 'cab_prime', pickupAreaLabel: 'UB City Mall', dropAreaLabel: 'Lavelle Road Courtyard', pickupDistanceKm: 0.5, tripDistanceKm: 8.8, estimatedDurationMin: 24, grossFarePaise: 31500, commissionBps: 1200, commissionPaise: 3780, netEarningsPaise: 27720, paymentMode: 'online' },
];

function createMockOffer(seq: number): SharedRideOffer {
  const tpl = MOCK_TEMPLATES[seq % MOCK_TEMPLATES.length];
  return {
    ...tpl,
    offerId: `mock-offer-${seq}-${Date.now()}`,
    rideId: `mock-ride-${seq}`,
    expiresAt: new Date(Date.now() + 30_000).toISOString(),
    isMock: true,
  };
}

/**
 * __DEV__ only rapid offer queue simulator (~12–15 jobs/min).
 * Lets designers & QA test 3D stacked offer cards, swipe-to-reject,
 * expiry advance, and haptics without touching or polluting the backend.
 */
export function useMockOfferQueue() {
  const [active, setActive] = useState(false);
  const [queue, setQueue] = useState<SharedRideOffer[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const seqRef = useRef(0);

  const enqueueNext = useCallback(() => {
    seqRef.current += 1;
    const next = createMockOffer(seqRef.current);
    setQueue((prev) => (prev.length >= 6 ? prev : [...prev, next]));
  }, []);

  const start = useCallback(() => {
    seqRef.current = 0;
    const initial = [createMockOffer(0), createMockOffer(1), createMockOffer(2)];
    seqRef.current = 3;
    setQueue(initial);
    setToast('Test queue active (~12–15 jobs/min)');
    setActive(true);
  }, []);

  const stop = useCallback(() => {
    setActive(false);
    setQueue([]);
    setToast(null);
  }, []);

  const dismissMock = useCallback((offerId: string) => {
    setQueue((prev) => prev.filter((item) => item.offerId !== offerId));
  }, []);

  const acceptMock = useCallback((offer: SharedRideOffer) => {
    setQueue((prev) => prev.filter((item) => item.offerId !== offer.offerId));
    setToast(`Test accepted: ${offer.pickupAreaLabel ?? 'Ride'} (no API call)`);
  }, []);

  useEffect(() => {
    if (!active) return;
    // Inject 1 new offer every 4.2s (~14 offers/min)
    const id = setInterval(() => {
      enqueueNext();
    }, 4200);
    return () => clearInterval(id);
  }, [active, enqueueNext]);

  useEffect(() => {
    if (!active) return;
    // Auto-purge expired mock offers so queue keeps flowing
    const id = setInterval(() => {
      const now = Date.now();
      setQueue((prev) =>
        prev.filter((item) => !item.expiresAt || new Date(item.expiresAt).getTime() > now),
      );
    }, 1000);
    return () => clearInterval(id);
  }, [active]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  return {
    active,
    queue,
    toast,
    start,
    stop,
    dismissMock,
    acceptMock,
  };
}
