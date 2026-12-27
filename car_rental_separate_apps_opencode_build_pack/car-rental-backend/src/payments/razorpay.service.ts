import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import Razorpay from 'razorpay';

@Injectable()
export class RazorpayService {
  private readonly logger = new Logger(RazorpayService.name);
  private razorpayClient: Razorpay | null = null;
  private keyId: string;
  private keySecret: string;
  private webhookSecret: string;

  constructor(private config: ConfigService) {
    const isProd = (process.env.NODE_ENV || '').toLowerCase() === 'production';
    this.keyId = process.env.RAZORPAY_KEY_ID || (isProd ? '' : 'rzp_test_dev_key_123');
    this.keySecret = process.env.RAZORPAY_KEY_SECRET || (isProd ? '' : 'rzp_test_secret_dev_123');
    this.webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET || this.keySecret;

    const keyLooksLive = this.keyId.startsWith('rzp_live_');
    const keyLooksTest = this.keyId.startsWith('rzp_test_');
    const weak =
      !this.keyId ||
      !this.keySecret ||
      this.keyId === 'rzp_test_dev_key_123' ||
      this.keySecret === 'rzp_test_secret_dev_123' ||
      this.keySecret.includes('change-me') ||
      (!keyLooksLive && !keyLooksTest);

    if (isProd && (!keyLooksLive || weak)) {
      // Never run production with test/default credentials: that would allow
      // order ids to be forged with a publicly known HMAC secret.
      this.logger.error('Razorpay is NOT configured with live credentials in production. Payments are disabled.');
    } else if (process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET && !weak) {
      try {
        this.razorpayClient = new Razorpay({
          key_id: this.keyId,
          key_secret: this.keySecret,
        });
        this.logger.log(`Razorpay SDK client initialized (${keyLooksLive ? 'live' : 'test'}).`);
      } catch (err: any) {
        this.logger.error(`Failed to initialize Razorpay SDK: ${err?.message}`);
      }
    } else {
      this.logger.log('Razorpay running in Test/Simulated Mode (development only).');
    }
  }

  getKeyId(): string {
    return this.keyId;
  }

  getMode(): 'live' | 'test' | 'unconfigured' {
    if (!this.keyId || !this.keySecret) return 'unconfigured';
    if (this.keyId.startsWith('rzp_live_')) return 'live';
    if (this.keyId.startsWith('rzp_test_')) return 'test';
    return 'unconfigured';
  }

  /**
   * Create Razorpay Order
   */
  async createOrder(amountINR: number, receipt: string, notes: Record<string, any> = {}) {
    const amountInPaise = Math.round(amountINR * 100);
    const isProd = (process.env.NODE_ENV || '').toLowerCase() === 'production';

    if (this.razorpayClient) {
      try {
        const order = await this.razorpayClient.orders.create({
          amount: amountInPaise,
          currency: 'INR',
          receipt,
          notes,
        });
        return {
          id: order.id,
          amount: order.amount,
          currency: order.currency,
          receipt: order.receipt,
          status: order.status,
          keyId: this.keyId,
        };
      } catch (err: any) {
        this.logger.error(`Razorpay order creation error: ${err?.message}`);
        throw new Error('Payment gateway unavailable. Please try again.');
      }
    }

    if (isProd) {
      // Simulated orders must never exist in production.
      this.logger.error('Refusing to create a simulated Razorpay order in production');
      throw new Error('Payment gateway is not configured');
    }

    // Dev/Test Fallback Order Generator (development only)
    const mockOrderId = `order_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    this.logger.log(`Generated simulated Razorpay Order ${mockOrderId} for ₹${amountINR} (${receipt})`);
    return {
      id: mockOrderId,
      amount: amountInPaise,
      currency: 'INR',
      receipt,
      status: 'created',
      keyId: this.keyId,
    };
  }

  /**
   * Execute a Razorpay refund with an idempotency key. The SDK's refund
   * helper does not expose the idempotency header, so this uses the REST API
   * directly with the configured key pair.
   */
  async createRefund(
    paymentId: string,
    amountINR: number,
    receipt: string,
    notes: Record<string, any> = {},
    idempotencyKey?: string,
  ) {
    const isProd = (process.env.NODE_ENV || '').toLowerCase() === 'production';
    const simulate =
      !this.razorpayClient || String(process.env.RAZORPAY_REFUND_SIMULATE || '').toLowerCase() === '1' || String(process.env.RAZORPAY_REFUND_SIMULATE || '').toLowerCase() === 'true';
    if (simulate) {
      if (isProd) {
        this.logger.error('Refusing to simulate a Razorpay refund in production');
        throw new Error('Refund gateway is not configured');
      }
      const seed = crypto
        .createHash('sha256')
        .update(`${paymentId}:${amountINR}:${idempotencyKey || receipt}`)
        .digest('hex')
        .slice(0, 18);
      this.logger.log(`Simulated Razorpay refund rfnd_sim_${seed} for ₹${amountINR}`);
      return {
        id: `rfnd_sim_${seed}`,
        payment_id: paymentId,
        amount: Math.round(amountINR * 100),
        currency: 'INR',
        status: 'processed',
        receipt,
        simulated: true,
        notes,
        created_at: Math.floor(Date.now() / 1000),
      };
    }

    const body = JSON.stringify({
      amount: Math.round(amountINR * 100),
      speed: 'normal',
      notes,
      receipt,
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Number(process.env.RAZORPAY_TIMEOUT_MS || 15000));
    try {
      const response = await fetch(
        `${String(process.env.RAZORPAY_API_BASE || 'https://api.razorpay.com/v1').replace(/\/$/, '')}/payments/${encodeURIComponent(paymentId)}/refund`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Basic ${Buffer.from(`${this.keyId}:${this.keySecret}`).toString('base64')}`,
            ...(idempotencyKey ? { 'x-razorpay-idempotency-key': idempotencyKey } : {}),
          },
          body,
          signal: controller.signal,
        },
      );
      const data: any = await response.json().catch(() => null);
      if (!response.ok) {
        const message =
          data?.error?.description || data?.error?.reason || data?.message || `Razorpay refund failed (${response.status})`;
        throw new Error(String(message));
      }
      if (!data?.id) throw new Error('Razorpay refund response did not include a refund id');
      return data;
    } catch (error: any) {
      if (error?.name === 'AbortError') throw new Error('Razorpay refund request timed out');
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Fetch the provider's current refund status for reconciliation. */
  async fetchRefund(paymentId: string, refundId: string) {
    const isProd = (process.env.NODE_ENV || '').toLowerCase() === 'production';
    if (!this.razorpayClient || refundId.startsWith('rfnd_sim_')) {
      if (isProd) throw new Error('Refund gateway is not configured');
      return {
        id: refundId,
        payment_id: paymentId,
        status: 'processed',
        simulated: true,
      };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    let response: Response;
    try {
      response = await fetch(
        `${String(process.env.RAZORPAY_API_BASE || 'https://api.razorpay.com/v1').replace(/\/$/, '')}/payments/${encodeURIComponent(paymentId)}/refunds/${encodeURIComponent(refundId)}`,
        {
          headers: {
            authorization: `Basic ${Buffer.from(`${this.keyId}:${this.keySecret}`).toString('base64')}`,
          },
          signal: controller.signal,
        },
      );
    } finally {
      clearTimeout(timer);
    }
    const data: any = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(data?.error?.description || data?.message || `Razorpay refund lookup failed (${response.status})`);
    }
    return data;
  }

  /**
   * Verify Razorpay Payment Signature (HMAC-SHA256, required).
   * Phase 3: missing signature NEVER verifies — no simulated bypass.
   */
  verifySignature(razorpayOrderId: string, razorpayPaymentId: string, razorpaySignature?: string): boolean {
    const isProd = (process.env.NODE_ENV || '').toLowerCase() === 'production';
    if (isProd && (this.getMode() !== 'live' || !this.keySecret || this.keySecret === 'rzp_test_secret_dev_123')) {
      this.logger.error('Refusing signature verification without live credentials in production');
      return false;
    }
    if (!razorpaySignature || !razorpayOrderId || !razorpayPaymentId) {
      return false;
    }

    try {
      const generatedSignature = crypto
        .createHmac('sha256', this.keySecret)
        .update(`${razorpayOrderId}|${razorpayPaymentId}`)
        .digest('hex');

      if (generatedSignature.length !== razorpaySignature.length) return false;
      return crypto.timingSafeEqual(Buffer.from(generatedSignature), Buffer.from(razorpaySignature));
    } catch (err: any) {
      this.logger.error(`Signature verification failed: ${err?.message}`);
      return false;
    }
  }

  /**
   * Phase 3: verify Razorpay webhook signature (HMAC-SHA256 over raw body).
   * Requires the X-Razorpay-Signature header; rejects when missing/invalid.
   */
  verifyWebhookSignature(rawBody: string | Buffer, signature?: string): boolean {
    const isProd = (process.env.NODE_ENV || '').toLowerCase() === 'production';
    if (isProd && (this.getMode() !== 'live' || !this.webhookSecret || this.webhookSecret === 'rzp_test_secret_dev_123')) {
      this.logger.error('Refusing webhook verification without live credentials in production');
      return false;
    }
    if (!signature) return false;
    try {
      const body = typeof rawBody === 'string' ? rawBody : rawBody.toString('utf8');
      const expected = crypto.createHmac('sha256', this.webhookSecret).update(body).digest('hex');
      if (expected.length !== signature.length) return false;
      return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
    } catch (err: any) {
      this.logger.error(`Webhook signature verification failed: ${err?.message}`);
      return false;
    }
  }
}
