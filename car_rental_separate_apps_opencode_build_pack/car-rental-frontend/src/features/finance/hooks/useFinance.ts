import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { discountsApi, invoicesApi, offersApi, paymentsApi, refundsApi } from '@/features/finance/api/finance.api';
import type { Discount } from '@/features/finance/types';
import { useToast } from '@/shared/components/feedback/Toast';
import { ApiError } from '@/lib/api-client';
import { useBranchStore } from '@/app/branch-store';

function errMsg(err: unknown, fallback: string) {
  return err instanceof ApiError ? err.message : fallback;
}

function invalidate(qc: ReturnType<typeof useQueryClient>) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: ['payments'] }),
    qc.invalidateQueries({ queryKey: ['invoices'] }),
    qc.invalidateQueries({ queryKey: ['discounts'] }),
    qc.invalidateQueries({ queryKey: ['offers'] }),
    qc.invalidateQueries({ queryKey: ['dashboard'] }),
    qc.invalidateQueries({ queryKey: ['reports'] }),
    qc.invalidateQueries({ queryKey: ['bookings'] }),
    qc.invalidateQueries({ queryKey: ['booking'] }),
    qc.invalidateQueries({ queryKey: ['refunds'] }),
  ]);
}

export function usePayments(page: number, status = '') {
  const { activeBranchId } = useBranchStore();
  const branchQuery = activeBranchId && activeBranchId !== 'all' ? `&branchId=${activeBranchId}` : '';
  return useQuery({ queryKey: ['payments', page, status, activeBranchId], queryFn: () => paymentsApi.list(page, status, branchQuery) });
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
      toast('Refund request submitted for approval', 'ok');
      await invalidate(qc);
    },
    onError: (err: unknown) => toast(errMsg(err, 'Refund request failed'), 'danger'),
  });
}

export function useRefunds(paymentId?: string) {
  return useQuery({
    queryKey: ['refunds', paymentId ?? 'all'],
    queryFn: () => refundsApi.list({ paymentId, limit: 50 }),
  });
}

export function useInvoices(page: number) {
  const { activeBranchId } = useBranchStore();
  const branchQuery = activeBranchId && activeBranchId !== 'all' ? `&branchId=${activeBranchId}` : '';
  return useQuery({ queryKey: ['invoices', page, activeBranchId], queryFn: () => invoicesApi.list(page, branchQuery) });
}

export function useDiscounts() {
  const { activeBranchId } = useBranchStore();
  const branchQuery = activeBranchId && activeBranchId !== 'all' ? `?branchId=${activeBranchId}` : '';
  return useQuery({ queryKey: ['discounts', activeBranchId], queryFn: () => discountsApi.list(branchQuery) });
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
  const { activeBranchId } = useBranchStore();
  const branchQuery = activeBranchId && activeBranchId !== 'all' ? `?branchId=${activeBranchId}` : '';
  return useQuery({ queryKey: ['offers', activeBranchId], queryFn: () => offersApi.list(branchQuery) });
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
