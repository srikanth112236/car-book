import { colors } from '../theme/tokens';

export type SplitCheckoutPayload = {
  provider?: string;
  keyId?: string;
  orderId?: string;
  amountPaise?: number;
  currency?: string;
};

/**
 * Best-effort native Razorpay checkout for split-share payment orders.
 * In Expo Go / dev adapter the native module is absent or no checkout payload
 * is returned; callers should then show the order status text and rely on the
 * verified webhook to mark the share paid.
 */
export async function openSplitCheckout(
  checkout?: SplitCheckoutPayload | null,
): Promise<'opened' | 'dev' | 'unavailable'> {
  if (!checkout?.keyId || !checkout?.orderId) return 'dev';
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('react-native-razorpay');
    const RazorpayCheckout = mod?.default ?? mod;
    if (!RazorpayCheckout?.open) return 'unavailable';
    await RazorpayCheckout.open({
      key: checkout.keyId,
      amount: Number(checkout.amountPaise ?? 0),
      currency: checkout.currency || 'INR',
      name: 'Kwiqdo',
      description: 'Split fare share payment',
      order_id: checkout.orderId,
      theme: { color: colors.light.primary },
    });
    return 'opened';
  } catch (error: any) {
    const message = String(error?.description || error?.message || '');
    if (/not registered|could not be found|native module|cancelled/i.test(message)) {
      return 'unavailable';
    }
    return 'unavailable';
  }
}
