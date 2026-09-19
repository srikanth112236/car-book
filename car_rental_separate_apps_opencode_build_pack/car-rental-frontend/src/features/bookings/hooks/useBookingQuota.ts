import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';

interface BookingQuotaData {
  bookingsUsed: number;
  trialBookingLimit: number;
  status: string;
  isTrial: boolean;
  reached: boolean;
  close: boolean;
}

const UNAVAILABLE: BookingQuotaData = {
  bookingsUsed: 0,
  trialBookingLimit: 0,
  status: '',
  isTrial: false,
  reached: false,
  close: false,
};

/**
 * Booking quota for the tenant's free trial (customTrialBookingLimit /
 * trialBookingLimit surfaced by /saas/my-subscription → quotaUsage).
 * Paid/active tenants are not trial-capped and get UNAVAILABLE (no widget).
 */
export function useBookingQuota(): { data?: BookingQuotaData; isLoading: boolean } {
  const { data, isLoading } = useQuery<BookingQuotaData>({
    queryKey: ['my-subscription-booking-quota'],
    queryFn: async () => {
      try {
        const res = (await api<any>('/saas/my-subscription')) as any;
        const status = res?.tenant?.status || '';
        const used = res?.quotaUsage?.bookingsUsed ?? 0;
        const limit = res?.quotaUsage?.trialBookingLimit ?? 10;
        const isTrial = status === 'trial_active' || status === 'trial_pending_payment';
        if (!isTrial) return UNAVAILABLE;
        return {
          bookingsUsed: used,
          trialBookingLimit: limit,
          status,
          isTrial: true,
          reached: used >= limit,
          close: !(used >= limit) && used >= limit - 2,
        };
      } catch {
        return UNAVAILABLE;
      }
    },
    staleTime: 60 * 1000,
  });

  const usable = data && data.isTrial ? data : UNAVAILABLE;
  return { data: usable, isLoading };
}