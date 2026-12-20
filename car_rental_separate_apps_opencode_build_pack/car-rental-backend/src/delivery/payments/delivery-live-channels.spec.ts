import 'reflect-metadata';
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import {
  DevUpiQrAdapter,
  HttpUpiQrAdapter,
  UnavailableUpiQrAdapter,
  resolveUpiQrAdapter,
  validateHttpUpiQrConfig,
} from '../cod/upi-qr.adapter';
import {
  DevRiderPayoutAdapter,
  HttpRiderPayoutAdapter,
  UnavailableRiderPayoutAdapter,
  resolveRiderPayoutAdapter,
  validateHttpPayoutConfig,
} from '../finance/rider-payout.adapter';
import { buildDeliveryPaymentsReadiness } from './delivery-payments-readiness.rules';

const NOW = new Date('2026-12-20T10:00:00.000Z');
const UPI_ENV = {
  NODE_ENV: 'test',
  DELIVERY_UPI_QR_PROVIDER: 'http',
  DELIVERY_UPI_QR_BASE_URL: 'https://upi.example.test/api',
  DELIVERY_UPI_QR_API_KEY: 'upi-api-key-123',
} as NodeJS.ProcessEnv;
const PAYOUT_ENV = {
  NODE_ENV: 'test',
  DELIVERY_PAYOUT_PROVIDER: 'http',
  DELIVERY_PAYOUT_BASE_URL: 'https://payout.example.test/v1',
  DELIVERY_PAYOUT_API_KEY: 'payout-api-key-123',
} as NodeJS.ProcessEnv;

describe('live UPI QR + rider payout adapters (Track 8.1 remaining channels)', () => {
  describe('HTTP UPI QR adapter', () => {
    it('validates config and resolves dev/live/fail-closed adapters by environment', () => {
      expect(validateHttpUpiQrConfig(UPI_ENV)).toEqual({ ok: true, missingEnv: [] });
      expect(validateHttpUpiQrConfig({ ...UPI_ENV, NODE_ENV: 'production', DELIVERY_UPI_QR_BASE_URL: 'http://upi.test' })).toMatchObject({
        ok: false,
        reason: 'UPI_QR_INSECURE_BASE_URL_IN_PRODUCTION',
      });
      expect(validateHttpUpiQrConfig({ NODE_ENV: 'test', DELIVERY_UPI_QR_PROVIDER: 'http' })).toMatchObject({
        ok: false,
        reason: 'MISSING_PROVIDER_CREDENTIALS',
        missingEnv: ['DELIVERY_UPI_QR_BASE_URL', 'DELIVERY_UPI_QR_API_KEY'],
      });
      expect(validateHttpUpiQrConfig({ ...UPI_ENV, DELIVERY_UPI_QR_API_KEY: 'change-me' })).toMatchObject({
        ok: false,
        reason: 'UPI_QR_PLACEHOLDER_CREDENTIALS',
      });

      expect(resolveUpiQrAdapter({ NODE_ENV: 'test', DELIVERY_UPI_QR_PROVIDER: 'dev' })).toBeInstanceOf(DevUpiQrAdapter);
      expect(resolveUpiQrAdapter({ NODE_ENV: 'production' })).toBeInstanceOf(UnavailableUpiQrAdapter);
      const prodMissing = resolveUpiQrAdapter({ NODE_ENV: 'production', DELIVERY_UPI_QR_PROVIDER: 'http' });
      expect(prodMissing).toBeInstanceOf(UnavailableUpiQrAdapter);
      const prodLive = resolveUpiQrAdapter({
        ...UPI_ENV,
        NODE_ENV: 'production',
      });
      expect(prodLive).toBeInstanceOf(HttpUpiQrAdapter);
      expect(prodLive.live).toBe(true);
      expect(prodLive.devMode).toBe(false);
    });

    it('creates QRs and verifies payments over HTTP with strict validation and fail-closed errors', async () => {
      const calls: Array<{ url: string; init: any }> = [];
      const fetchImpl = jest.fn(async (url: string, init: any) => {
        calls.push({ url, init });
        if (url.endsWith('/upi/qr')) {
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                qrId: 'qr_live_1',
                upiUri: 'upi://pay?pa=merchant@upi&am=139.24&cu=INR&tr=COD-1',
                qrPayload: 'upi://pay?pa=merchant@upi&am=139.24&cu=INR&tr=COD-1',
                amountPaise: 13924,
                currency: 'INR',
                provider: 'upi-vendor',
                expiresAt: '2026-12-20T10:15:00.000Z',
              }),
          };
        }
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              verified: true,
              provider: 'upi-vendor',
              upiRef: 'UPI-REF-1234',
              amountPaise: 13924,
              paidAt: '2026-12-20T10:02:00.000Z',
            }),
        };
      });
      const adapter = new HttpUpiQrAdapter(UPI_ENV, { fetchImpl });
      expect(adapter.live).toBe(true);
      const qr = await adapter.createQr({
        companyId: 'comp_a',
        jobId: 'job_1',
        jobNumber: 'DEL-1',
        amountPaise: 13924,
        currency: 'INR',
        reference: 'COD-DEL-1',
        idempotencyKey: 'cod-qr:comp_a:job_1:13924',
        expiresInSec: 900,
        now: NOW,
      });
      expect(qr).toMatchObject({
        provider: 'upi-vendor',
        qrId: 'qr_live_1',
        upiUri: 'upi://pay?pa=merchant@upi&am=139.24&cu=INR&tr=COD-1',
        qrPayload: 'upi://pay?pa=merchant@upi&am=139.24&cu=INR&tr=COD-1',
        amountPaise: 13924,
        currency: 'INR',
        live: true,
        devMode: false,
        expiresAt: '2026-12-20T10:15:00.000Z',
      });
      expect(qr.disclosure).toContain('UPI QR created with the configured provider');
      expect(calls[0].url).toBe('https://upi.example.test/api/upi/qr');
      expect(calls[0].init.headers.authorization).toBe('Bearer upi-api-key-123');
      expect(calls[0].init.headers['x-idempotency-key']).toBe('cod-qr:comp_a:job_1:13924');
      expect(JSON.parse(calls[0].init.body)).toMatchObject({
        companyId: 'comp_a',
        jobId: 'job_1',
        jobNumber: 'DEL-1',
        amountPaise: 13924,
        currency: 'INR',
        reference: 'COD-DEL-1',
        expiresInSec: 900,
      });

      const verified = await adapter.verifyPayment({
        companyId: 'comp_a',
        jobId: 'job_1',
        amountPaise: 13924,
        upiRef: 'UPI-REF-1234',
        qrId: 'qr_live_1',
        now: NOW,
      });
      expect(verified).toMatchObject({
        verified: true,
        provider: 'upi-vendor',
        upiRef: 'UPI-REF-1234',
        amountPaise: 13924,
        paidAt: '2026-12-20T10:02:00.000Z',
        live: true,
        devMode: false,
      });
      expect(calls[1].url).toBe('https://upi.example.test/api/upi/verify');
      expect(JSON.parse(calls[1].init.body)).toMatchObject({
        companyId: 'comp_a',
        jobId: 'job_1',
        amountPaise: 13924,
        currency: 'INR',
        upiRef: 'UPI-REF-1234',
        qrId: 'qr_live_1',
      });

      const failureFetch = jest.fn(async (url: string) => {
        if (url.endsWith('/upi/qr')) {
          return { ok: false, status: 502, text: async () => JSON.stringify({ error: { code: 'DOWN' } }) };
        }
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ verified: true, upiRef: 'UPI-REF-1234', amountPaise: 1 }),
        };
      });
      const failing = new HttpUpiQrAdapter(UPI_ENV, { fetchImpl: failureFetch });
      await expect(
        failing.createQr({ companyId: 'comp_a', jobId: 'job_1', amountPaise: 13924, currency: 'INR' }),
      ).rejects.toMatchObject({
        status: 503,
        response: expect.objectContaining({ code: 'UPI_QR_UNAVAILABLE', reason: 'HTTP_502:DOWN' }),
      });
      await expect(
        failing.verifyPayment({ companyId: 'comp_a', jobId: 'job_1', amountPaise: 13924, upiRef: 'UPI-REF-1234' }),
      ).rejects.toMatchObject({ response: expect.objectContaining({ reason: 'AMOUNT_MISMATCH' }) });

      const timeout = new HttpUpiQrAdapter(UPI_ENV, {
        fetchImpl: jest.fn(async () => {
          const err: any = new Error('aborted');
          err.name = 'AbortError';
          throw err;
        }),
      });
      await expect(
        timeout.createQr({ companyId: 'comp_a', jobId: 'job_1', amountPaise: 13924, currency: 'INR' }),
      ).rejects.toMatchObject({ response: expect.objectContaining({ reason: 'TIMEOUT' }) });

      const invalid = new HttpUpiQrAdapter(UPI_ENV, {
        fetchImpl: jest.fn(async () => ({ ok: true, status: 200, text: async () => '{}' })),
      });
      await expect(
        invalid.createQr({ companyId: 'comp_a', jobId: 'job_1', amountPaise: 13924, currency: 'INR' }),
      ).rejects.toMatchObject({ response: expect.objectContaining({ reason: 'INVALID_QR_RESPONSE' }) });
      await expect(
        invalid.createQr({ companyId: 'comp_a', jobId: 'job_1', amountPaise: 0, currency: 'INR' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('HTTP rider payout adapter', () => {
    it('validates config and resolves dev/live/fail-closed adapters by environment', () => {
      expect(validateHttpPayoutConfig(PAYOUT_ENV)).toEqual({ ok: true, missingEnv: [] });
      expect(
        validateHttpPayoutConfig({ ...PAYOUT_ENV, NODE_ENV: 'production', DELIVERY_PAYOUT_BASE_URL: 'http://payout.test' }),
      ).toMatchObject({ ok: false, reason: 'PAYOUT_INSECURE_BASE_URL_IN_PRODUCTION' });
      expect(validateHttpPayoutConfig({ NODE_ENV: 'test', DELIVERY_PAYOUT_PROVIDER: 'http' })).toMatchObject({
        ok: false,
        reason: 'MISSING_PROVIDER_CREDENTIALS',
        missingEnv: ['DELIVERY_PAYOUT_BASE_URL', 'DELIVERY_PAYOUT_API_KEY'],
      });
      expect(validateHttpPayoutConfig({ ...PAYOUT_ENV, DELIVERY_PAYOUT_API_KEY: 'placeholder' })).toMatchObject({
        ok: false,
        reason: 'PAYOUT_PLACEHOLDER_CREDENTIALS',
      });

      expect(resolveRiderPayoutAdapter({ NODE_ENV: 'test', DELIVERY_PAYOUT_PROVIDER: 'dev' })).toBeInstanceOf(
        DevRiderPayoutAdapter,
      );
      expect(resolveRiderPayoutAdapter({ NODE_ENV: 'production' })).toBeInstanceOf(UnavailableRiderPayoutAdapter);
      expect(
        resolveRiderPayoutAdapter({ NODE_ENV: 'production', DELIVERY_PAYOUT_PROVIDER: 'http' }),
      ).toBeInstanceOf(UnavailableRiderPayoutAdapter);
      const live = resolveRiderPayoutAdapter({ ...PAYOUT_ENV, NODE_ENV: 'production' });
      expect(live).toBeInstanceOf(HttpRiderPayoutAdapter);
      expect(live.live).toBe(true);
      expect(live.devMode).toBe(false);
    });

    it('submits per-rider payouts over HTTP with destination validation, item references and fail-closed errors', async () => {
      const calls: Array<{ url: string; init: any }> = [];
      const fetchImpl = jest.fn(async (url: string, init: any) => {
        calls.push({ url, init });
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              id: 'pout_1',
              status: 'pending',
              provider: 'payout-vendor',
              items: [{ riderId: 'rider_1', reference: 'tr_1' }],
            }),
        };
      });
      const adapter = new HttpRiderPayoutAdapter(PAYOUT_ENV, { fetchImpl });
      const input = {
        batchId: 'rpay_1',
        companyId: 'comp_a',
        method: 'bank' as const,
        totalAmount: 150,
        riderCount: 1,
        periodFrom: new Date('2026-12-01T00:00:00.000Z'),
        periodTo: new Date('2026-12-31T23:59:59.000Z'),
        notes: 'Weekly payout',
        items: [
          {
            itemId: 'rpi_1',
            riderId: 'rider_1',
            amount: 150,
            method: 'bank' as const,
            destination: {
              accountHolderName: 'Asha Rao',
              bankAccountNumber: '123456789012',
              ifscCode: 'HDFC0001234',
            },
            destinationMasked: '******9012',
          },
        ],
      };
      const result = await adapter.createPayout(input);
      expect(result).toMatchObject({
        reference: 'pout_1',
        provider: 'payout-vendor',
        status: 'pending',
        live: true,
        devMode: false,
        itemReferences: { rider_1: 'tr_1' },
      });
      expect(result.disclosure).toContain('final settlement requires provider confirmation');
      expect(calls[0].url).toBe('https://payout.example.test/v1/payouts');
      expect(calls[0].init.headers.authorization).toBe('Bearer payout-api-key-123');
      expect(calls[0].init.headers['x-idempotency-key']).toBe('payout-batch:comp_a:rpay_1');
      expect(JSON.parse(calls[0].init.body)).toMatchObject({
        batchId: 'rpay_1',
        companyId: 'comp_a',
        currency: 'INR',
        method: 'bank',
        totalAmountPaise: 15000,
        riderCount: 1,
        notes: 'Weekly payout',
        items: [
          {
            itemId: 'rpi_1',
            riderId: 'rider_1',
            amountPaise: 15000,
            method: 'bank',
            destination: {
              accountHolderName: 'Asha Rao',
              accountNumber: '123456789012',
              ifscCode: 'HDFC0001234',
            },
            destinationMasked: '******9012',
          },
        ],
      });

      const missingDestination = new HttpRiderPayoutAdapter(PAYOUT_ENV, { fetchImpl });
      await expect(
        missingDestination.createPayout({ ...input, items: [{ ...input.items[0], destination: {} as any }] }),
      ).rejects.toMatchObject({
        status: 400,
        response: expect.objectContaining({ code: 'PAYOUT_DESTINATION_REQUIRED' }),
      });

      await expect(
        missingDestination.createPayout({ ...input, totalAmount: 151 }),
      ).rejects.toMatchObject({
        status: 400,
        response: expect.objectContaining({ code: 'PAYOUT_TOTAL_MISMATCH' }),
      });
      await expect(
        missingDestination.createPayout({ ...input, riderCount: 2 }),
      ).rejects.toMatchObject({
        status: 400,
        response: expect.objectContaining({ code: 'PAYOUT_RIDER_COUNT_MISMATCH' }),
      });
      expect(fetchImpl).toHaveBeenCalledTimes(1);

      const rejected = new HttpRiderPayoutAdapter(PAYOUT_ENV, {
        fetchImpl: jest.fn(async () => ({
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ id: 'pout_2', status: 'failed' }),
        })),
      });
      await expect(rejected.createPayout(input)).rejects.toMatchObject({
        status: 503,
        response: expect.objectContaining({ code: 'PAYOUT_PROVIDER_UNAVAILABLE', reason: 'PAYOUT_PROVIDER_REJECTED' }),
      });

      const httpError = new HttpRiderPayoutAdapter(PAYOUT_ENV, {
        fetchImpl: jest.fn(async () => ({
          ok: false,
          status: 502,
          text: async () => JSON.stringify({ error: { code: 'BANK_DOWN' } }),
        })),
      });
      await expect(httpError.createPayout(input)).rejects.toMatchObject({
        status: 503,
        response: expect.objectContaining({ reason: 'HTTP_502:BANK_DOWN' }),
      });

      const timeout = new HttpRiderPayoutAdapter(PAYOUT_ENV, {
        fetchImpl: jest.fn(async () => {
          const err: any = new Error('aborted');
          err.name = 'AbortError';
          throw err;
        }),
      });
      await expect(timeout.createPayout(input)).rejects.toMatchObject({
        response: expect.objectContaining({ reason: 'TIMEOUT' }),
      });
    });
  });

  describe('payments readiness with live UPI/payout configuration', () => {
    it('can pass all code/env checks once all providers, refs and GST sample are configured', () => {
      const report = buildDeliveryPaymentsReadiness({
        env: {
          DELIVERY_ENABLED: 'true',
          DELIVERY_PAYMENT_PROVIDER: 'razorpay',
          RAZORPAY_KEY_ID: 'rzp_live_key_123',
          RAZORPAY_KEY_SECRET: 'live-secret',
          RAZORPAY_WEBHOOK_SECRET: 'live-whsec',
          DELIVERY_COD_ENABLED: 'true',
          DELIVERY_COD_REMITTANCE_OWNER: 'ops/remittance-owner-ref',
          ...UPI_ENV,
          ...PAYOUT_ENV,
          NODE_ENV: 'production',
          DELIVERY_FINANCE_SIGNOFF_REF: 'finance/signoff-ref',
          DELIVERY_GST_APPROVAL_REF: 'tax/gst-ref',
          DELIVERY_FINANCE_RECON_REF: 'finance/recon-ref',
          DELIVERY_ESCROW_POLICY_REF: 'policy/escrow-ref',
          DELIVERY_REFUND_POLICY_REF: 'policy/refund-ref',
        } as NodeJS.ProcessEnv,
        now: NOW,
        gstInvoices: [
          { invoiceId: 'inv_1', currency: 'INR', baseAmount: 1499, gstPct: 18, taxAmount: 269.82, totalAmount: 1768.82 },
        ],
      });
      expect(report.blockers).toEqual([]);
      expect(report.ok).toBe(true);
      expect(report.liveReady).toBe(true);
      expect(report.externalEvidence).toMatchObject({
        financeSignoff: true,
        gstApproval: true,
        financeReconciliation: true,
        escrowPolicy: true,
        refundPolicy: true,
        codRemittanceOwner: true,
      });
      expect(report.checks.find((check) => check.id === 'payout_provider')).toMatchObject({ ok: true, required: true });
      expect(report.checks.find((check) => check.id === 'cod_upi_qr_provider')).toMatchObject({ ok: true, required: true });
      expect(report.checks.find((check) => check.id === 'gst_invoice_integrity')).toMatchObject({ ok: true, required: true });
    });
  });
});
