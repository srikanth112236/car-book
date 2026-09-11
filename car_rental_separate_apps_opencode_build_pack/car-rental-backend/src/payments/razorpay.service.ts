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

  constructor(private config: ConfigService) {
    this.keyId = process.env.RAZORPAY_KEY_ID || 'rzp_test_dev_key_123';
    this.keySecret = process.env.RAZORPAY_KEY_SECRET || 'rzp_test_secret_dev_123';

    if (process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET) {
      try {
        this.razorpayClient = new Razorpay({
          key_id: this.keyId,
          key_secret: this.keySecret,
        });
        this.logger.log('Razorpay SDK client initialized cleanly.');
      } catch (err: any) {
        this.logger.error(`Failed to initialize Razorpay SDK: ${err?.message}`);
      }
    } else {
      this.logger.log('Razorpay running in Test/Simulated Mode (key_id: rzp_test_dev_key_123).');
    }
  }

  getKeyId(): string {
    return this.keyId;
  }

  /**
   * Create Razorpay Order
   */
  async createOrder(amountINR: number, receipt: string, notes: Record<string, any> = {}) {
    const amountInPaise = Math.round(amountINR * 100);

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
      }
    }

    // Dev/Test Fallback Order Generator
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
   * Verify Razorpay Payment Signature (HMAC-SHA256, required).
   * Phase 3: missing signature NEVER verifies — no simulated bypass.
   */
  verifySignature(razorpayOrderId: string, razorpayPaymentId: string, razorpaySignature?: string): boolean {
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
    if (!signature) return false;
    try {
      const body = typeof rawBody === 'string' ? rawBody : rawBody.toString('utf8');
      const expected = crypto.createHmac('sha256', this.keySecret).update(body).digest('hex');
      if (expected.length !== signature.length) return false;
      return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
    } catch (err: any) {
      this.logger.error(`Webhook signature verification failed: ${err?.message}`);
      return false;
    }
  }
}
