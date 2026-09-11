import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { discountsApi, invoicesApi, offersApi, paymentsApi } from '@/features/finance/api/finance.api';
import type { Discount } from '@/features/finance/types';
import { useToast } from '@/shared/components/feedback/Toast';
import { ApiError } from '@/lib/api-client';

function errMsg(err: unknown, fallback: string) {
  return err instanceof ApiError ? err.message : fallback;
}

function invalidate(qc: ReturnType<typeof useQueryClient>) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: ['payments'] }),
    qc.invalidateQueries({ queryKey: ['invoices'] }),
    qc.invalidateQueries({ queryKey: ['discounts'] }),
    qc.invalidateQueries({ queryKey: ['offers'] }),
  ]);
}

export function usePayments(page: number, status = '') {
  return useQuery({ queryKey: ['payments', page, status], queryFn: () => paymentsApi.list(page, status) });
}

export function useRecordPayment(onDone?: () => void) {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: paymentsApi.record,
    onSuccess: async () => {
      toast('Payment recorded', 'ok');
      await invalidate(qc);
      onDone?.();
    },
    onError: (err: unknown) => toast(errMsg(err, 'Payment failed'), 'danger'),
  });
}

export function useRefundPayment() {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, amount, reason, idempotencyKey }: { id: string; amount?: number; reason?: string; idempotencyKey?: string }) =>
      paymentsApi.refund(id, amount, reason, idempotencyKey),
    onSuccess: async () => {
      toast('Refund processed', 'ok');
      await invalidate(qc);
    },
    onError: (err: unknown) => toast(errMsg(err, 'Refund failed'), 'danger'),
  });
}

export function useInvoices(page: number) {
  return useQuery({ queryKey: ['invoices', page], queryFn: () => invoicesApi.list(page) });
}

export function useDiscounts() {
  return useQuery({ queryKey: ['discounts'], queryFn: discountsApi.list });
}

export function useSaveDiscount(onDone?: () => void) {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: discountsApi.create,
    onSuccess: async () => {
      toast('Discount saved', 'ok');
      await qc.invalidateQueries({ queryKey: ['discounts'] });
      onDone?.();
    },
    onError: (err: unknown) => toast(errMsg(err, 'Save failed'), 'danger'),
  });
}

export function useToggleDiscount() {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) =>
      apiPatchDiscount(id, active),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['discounts'] });
    },
    onError: (err: unknown) => toast(errMsg(err, 'Update failed'), 'danger'),
  });
}

function apiPatchDiscount(id: string, active: boolean) {
  return api<Discount>(`/discounts/${id}`, { method: 'PATCH', body: { active } });
}

export function useOffers() {
  return useQuery({ queryKey: ['offers'], queryFn: offersApi.list });
}

export function useSaveOffer(onDone?: () => void) {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: offersApi.create,
    onSuccess: async () => {
      toast('Offer saved', 'ok');
      await qc.invalidateQueries({ queryKey: ['offers'] });
      onDone?.();
    },
    onError: (err: unknown) => toast(errMsg(err, 'Save failed'), 'danger'),
  });
}

export function useOfferStatus() {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) => offersApi.setStatus(id, status),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['offers'] });
    },
    onError: (err: unknown) => toast(errMsg(err, 'Update failed'), 'danger'),
  });
}
