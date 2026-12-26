import * as Haptics from 'expo-haptics';
import { AccessibilityInfo } from 'react-native';

/**
 * Plays a single-shot confirmation cue for verified server-paid company UPI QR.
 * Uses native haptic notification + accessibility announcement ("Payment received").
 * Failures are swallowed so the verified paid UI always renders.
 */
export async function playRiderPaymentChime(amountLabel?: string): Promise<void> {
  try {
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  } catch {
    // Non-fatal on simulators or devices without haptics.
  }
  try {
    const message = amountLabel ? `Payment received. ${amountLabel}` : 'Payment received';
    AccessibilityInfo.announceForAccessibility(message);
  } catch {
    // Non-fatal.
  }
}
