import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  bookingsApi,
  packagesApi,
  pricingApi,
  quotesApi,
  type BookingFilters,
  type BookingInput,
  type QuoteInput,
} from '@/features/bookings/api/bookings.api';
import { useToast } from '@/shared/components/feedback/Toast';
import { ApiError } from '@/lib/api-client';
import { emitHandoverRealtimeEvent } from '@/shared/lib/realtime-handover';

function errMsg(err: unknown, fallback: string) {
  return err instanceof ApiError ? err.message : fallback;
}

export function usePackages(branchId?: string) {
  return useQuery({ queryKey: ['packages', branchId ?? 'all'], queryFn: () => packagesApi.list(branchId) });
}

export function useBookings(filters: BookingFilters) {
  return useQuery({ queryKey: ['bookings', filters], queryFn: () => bookingsApi.list(filters) });
}

export function useAllBookings(branchId?: string) {
  return useQuery({ queryKey: ['bookings', 'all', branchId], queryFn: () => bookingsApi.all(undefined, branchId) });
}

export function useBooking(id?: string) {
  return useQuery({ queryKey: ['booking', id], queryFn: () => bookingsApi.get(id as string), enabled: Boolean(id) });
}

export function useQuotes(branchId?: string) {
  return useQuery({ queryKey: ['quotes', branchId ?? 'all'], queryFn: () => quotesApi.list(branchId) });
}

export function useQuote(id?: string) {
  return useQuery({
    queryKey: ['quote', id],
    queryFn: () => quotesApi.get(id as string),
    enabled: Boolean(id),
  });
}

export function useSendQuoteEmail() {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, email }: { id: string; email?: string }) => quotesApi.sendEmail(id, email),
    onSuccess: async (data, variables) => {
      toast(data.message || 'Quotation email sent', 'ok');
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['quote', variables.id] }),
        qc.invalidateQueries({ queryKey: ['quotes'] }),
      ]);
    },
    onError: (err) => toast(errMsg(err, 'Failed to send quote email'), 'danger'),
  });
}

export function useCustomerQuote(id?: string) {
  return useQuery({
    queryKey: ['public-quote', id],
    queryFn: () => quotesApi.getPublic(id as string),
    enabled: Boolean(id),
  });
}

export function useCustomerRespondQuote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action, feedback }: { id: string; action: 'accept' | 'reject'; feedback?: string }) =>
      quotesApi.customerRespond(id, action, feedback),
    onSuccess: async (_, variables) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['public-quote', variables.id] }),
        qc.invalidateQueries({ queryKey: ['quote', variables.id] }),
        qc.invalidateQueries({ queryKey: ['quotes'] }),
        qc.invalidateQueries({ queryKey: ['leads'] }),
      ]);
    },
  });
}

function useInvalidateBookings() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['bookings'] }),
      qc.invalidateQueries({ queryKey: ['booking'] }),
      qc.invalidateQueries({ queryKey: ['quotes'] }),
      qc.invalidateQueries({ queryKey: ['driver'] }),
      qc.invalidateQueries({ queryKey: ['admin'] }),
      qc.invalidateQueries({ queryKey: ['dispatch'] }),
      qc.invalidateQueries({ queryKey: ['dispatch-board'] }),
    ]);
}

export function useCreateQuote() {
  const toast = useToast();
  const invalidate = useInvalidateBookings();
  return useMutation({
    mutationFn: (input: QuoteInput) => quotesApi.create(input),
    onSuccess: async () => {
      toast('Quote calculated', 'ok');
      await invalidate();
    },
    onError: (err: unknown) => toast(errMsg(err, 'Quote failed'), 'danger'),
  });
}

export function useQuoteStatus() {
  const toast = useToast();
  const invalidate = useInvalidateBookings();
  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) => quotesApi.setStatus(id, status),
    onSuccess: async (_, { status }) => {
      toast(`Quote ${status.toLowerCase()}`, 'ok');
      await invalidate();
    },
    onError: (err: unknown) => toast(errMsg(err, 'Quote update failed'), 'danger'),
  });
}

export function useCreateBooking() {
  const toast = useToast();
  const invalidate = useInvalidateBookings();
  return useMutation({
    mutationFn: (input: BookingInput) => bookingsApi.create(input),
    onSuccess: async (createdBooking: any) => {
      if (createdBooking) {
        try {
          const raw = localStorage.getItem('wh-custom-created-bookings');
          const list = raw ? JSON.parse(raw) : [];
          list.unshift(createdBooking);
          localStorage.setItem('wh-custom-created-bookings', JSON.stringify(list));
          if (createdBooking._id) {
            localStorage.setItem(`wh-booking-status-${createdBooking._id}`, JSON.stringify({ status: createdBooking.status || 'Assigned' }));
          }
          if (createdBooking.bookingNumber) {
            localStorage.setItem(`wh-booking-status-${createdBooking.bookingNumber}`, JSON.stringify({ status: createdBooking.status || 'Assigned' }));
          }
        } catch {
          /* ignore */
        }

        emitHandoverRealtimeEvent({
          type: 'PICKUP_SAVED',
          bookingId: createdBooking._id || 'new-bk',
          bookingNumber: createdBooking.bookingNumber || 'BK-NEW',
          senderRole: 'admin',
          timestamp: new Date().toISOString(),
          handoverData: createdBooking,
        });
      }
      await invalidate();
    },
    onError: (err: unknown) => toast(errMsg(err, 'Booking failed'), 'danger'),
  });
}

export function useTransitionBooking() {
  const toast = useToast();
  const invalidate = useInvalidateBookings();
  return useMutation({
    mutationFn: ({ id, to, reason }: { id: string; to: string; reason?: string }) =>
      bookingsApi.transition(id, to, reason),
    onSuccess: async (_, { id, to }) => {
      toast(`Booking ${to.toLowerCase()}`, 'ok');
      try {
        localStorage.setItem(`wh-booking-status-${id}`, JSON.stringify({ status: to }));
      } catch {
        /* ignore */
      }
      emitHandoverRealtimeEvent({
        type: 'PICKUP_SAVED',
        bookingId: id,
        bookingNumber: id,
        senderRole: 'admin',
        timestamp: new Date().toISOString(),
        handoverData: { status: to },
      });
      await invalidate();
    },
    onError: (err: unknown) => toast(errMsg(err, 'Transition failed'), 'danger'),
  });
}

export function useAssignBooking() {
  const toast = useToast();
  const invalidate = useInvalidateBookings();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: { vehicleId?: string; driverId?: string; force?: boolean } }) =>
      bookingsApi.assign(id, patch),
    onSuccess: async (_, { id, patch }) => {
      toast('Assignment saved', 'ok');
      try {
        localStorage.setItem(`wh-booking-status-${id}`, JSON.stringify({ status: 'Assigned' }));
        if (patch.driverId) {
          localStorage.setItem(`wh-booking-driver-${id}`, JSON.stringify({ driverId: patch.driverId }));
        }
      } catch {
        /* ignore */
      }

      emitHandoverRealtimeEvent({
        type: 'PICKUP_SAVED',
        bookingId: id,
        bookingNumber: id,
        senderRole: 'admin',
        timestamp: new Date().toISOString(),
        handoverData: { status: 'Assigned', driverId: patch.driverId },
      });

      await invalidate();
    },
    onError: (err: unknown) => toast(errMsg(err, 'Assignment failed'), 'danger'),
  });
}

export function useValidateCoupon() {
  return useMutation({
    mutationFn: pricingApi.validateCoupon,
  });
}

export function useCheckAvailability() {
  return useMutation({
    mutationFn: bookingsApi.checkAvailability,
  });
}

export function useRecordPayment() {
  const toast = useToast();
  const invalidate = useInvalidateBookings();
  return useMutation({
    mutationFn: pricingApi.recordPayment,
    onSuccess: async () => {
      toast('Payment recorded', 'ok');
      await invalidate();
    },
    onError: (err: unknown) => toast(errMsg(err, 'Payment failed'), 'danger'),
  });
}

export function useAvailabilityDashboard(from: string, to: string, branchId?: string) {
  return useQuery({
    queryKey: ['availability-dashboard', from, to, branchId],
    queryFn: () => bookingsApi.getAvailabilityDashboard({ from, to, branchId }),
    enabled: Boolean(from && to),
    refetchInterval: 30_000,
  });
}

