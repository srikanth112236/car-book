import { api } from '@/lib/api-client';
import type { Discount, Invoice, Offer, Paged, Payment } from '@/features/finance/types';

export const paymentsApi = {
  list: (page: number, status = '') => {
    const p = new URLSearchParams({ page: String(page), limit: '20' });
    if (status) p.set('status', status);
    return api<Paged<Payment>>(`/payments?${p.toString()}`);
  },
  get: (id: string) => api<Payment>(`/payments/${id}`),
  record: (input: {
    bookingId: string;
    customerId?: string;
    amount: number;
    method: string;
    idempotencyKey?: string;
    providerReference?: string;
    notes?: string;
    proofUrl?: string;
    receiptUrl?: string;
  }) => api<Payment>('/payments', { method: 'POST', body: input }),
  refund: (id: string, amount?: number, reason?: string, idempotencyKey?: string) =>
    api<Payment>(`/payments/${id}/refund`, { method: 'POST', body: { amount, reason, idempotencyKey } }),
};

export const invoicesApi = {
  list: (page: number) => api<Paged<Invoice>>(`/invoices?page=${page}&limit=20`),
  get: (id: string) => api<Invoice>(`/invoices/${id}`),
  byBooking: (bookingId: string) =>
    api<{ success: boolean; data: Invoice[] }>(`/invoices?bookingId=${bookingId}&limit=5`).then((r) => r.data[0]),
  generate: (bookingId: string) => api<Invoice>(`/invoices/from-booking/${bookingId}`, { method: 'POST' }),
};

export const discountsApi = {
  list: () => api<Discount[]>('/discounts'),
  create: (input: Partial<Discount>) => api<Discount>('/discounts', { method: 'POST', body: input }),
};

export const offersApi = {
  list: () => api<Offer[]>('/offers?active=false'),
  create: (input: Partial<Offer>) => api<Offer>('/offers', { method: 'POST', body: input }),
  setStatus: (id: string, status: string) => api<Offer>(`/offers/${id}`, { method: 'PATCH', body: { status } }),
};
