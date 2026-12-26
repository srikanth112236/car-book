import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { AlertCircle, ArrowRight, X } from 'lucide-react-native';
import { useEffect } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInUp } from 'react-native-reanimated';
import { colors, elevation, radii, spacing } from '../../theme/tokens';

const p = colors.light;

export type AuthErrorGuide = {
  title: string;
  summary: string;
  steps: string[];
  actionLabel?: string;
  actionType?: 'register' | 'login' | 'forgot' | 'verify';
};

export function resolveAuthErrorGuide(raw: string, context: 'login' | 'register' | 'forgot'): AuthErrorGuide {
  const low = raw.toLowerCase();

  if (low.includes('not found') || low.includes('register first')) {
    return {
      title: 'Account not found',
      summary: 'No Kwiqdo account matches these details yet.',
      steps: [
        'Tap "Create Account" below',
        'Enter your mobile number and password',
        'Sign back in right away',
      ],
      actionLabel: 'Create Account Now',
      actionType: 'register',
    };
  }

  if (low.includes('already exists') || low.includes('already registered')) {
    return {
      title: 'Account already exists',
      summary: 'This mobile number or email is already registered with Kwiqdo.',
      steps: [
        'Go to Sign In instead of Register',
        'Use Forgot Password if you do not remember it',
      ],
      actionLabel: 'Go to Sign In',
      actionType: 'login',
    };
  }

  if (low.includes('verif')) {
    return {
      title: 'Email verification needed',
      summary: 'Please verify your email once before signing in.',
      steps: [
        'Tap "Verify / Resend Link" below',
        'Open the link (or auto-verify in dev) and sign in',
      ],
      actionLabel: 'Verify / Resend Link',
      actionType: 'verify',
    };
  }

  if (low.includes('credential') || low.includes('password') || low.includes('attempts')) {
    return {
      title: context === 'forgot' ? 'Check reset details' : 'Incorrect password',
      summary: raw,
      steps:
        context === 'forgot'
          ? ['Copy the full reset token', 'Use at least 8 characters for the new password']
          : ['Check spelling or Caps Lock', 'Or tap "Reset Password" to set a new one'],
      ...(context !== 'forgot'
        ? { actionLabel: 'Reset Password', actionType: 'forgot' as const }
        : {}),
    };
  }

  if (low.includes('network') || low.includes('fetch') || low.includes('timeout')) {
    return {
      title: 'Connection issue',
      summary: 'Could not reach the Kwiqdo server right now.',
      steps: ['Check Wi-Fi or mobile data', 'Make sure the server is running, then retry'],
    };
  }

  return {
    title: 'Unable to continue',
    summary: raw,
    steps: ['Review the highlighted details', 'Try submitting again'],
  };
}

export function AuthErrorModal({
  error,
  context,
  emailHint,
  onClose,
  onResendVerify,
}: {
  error: string;
  context: 'login' | 'register' | 'forgot';
  emailHint?: string;
  onClose: () => void;
  onResendVerify?: () => void;
}) {
  const open = Boolean(error.trim());

  useEffect(() => {
    if (open) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined);
    }
  }, [open]);

  if (!open) return null;

  const guide = resolveAuthErrorGuide(error, context);

  const handleAction = () => {
    onClose();
    if (guide.actionType === 'register') {
      router.replace('/(auth)/register');
    } else if (guide.actionType === 'login') {
      router.replace('/login');
    } else if (guide.actionType === 'forgot') {
      router.push({
        pathname: '/(auth)/forgot-password',
        params: emailHint?.includes('@') ? { email: emailHint.trim() } : undefined,
      });
    } else if (guide.actionType === 'verify') {
      onResendVerify?.();
    }
  };

  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Animated.View entering={FadeInUp.duration(240)} style={styles.card}>
          <View style={styles.topRow}>
            <View style={styles.iconBadge}>
              <AlertCircle color="#B91C1C" size={20} strokeWidth={2.4} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>{guide.title}</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close error dialog"
              onPress={onClose}
              hitSlop={8}
              style={styles.closeBtn}
            >
              <X color={p.onSurfaceVariant} size={17} strokeWidth={2.3} />
            </Pressable>
          </View>

          <Text style={styles.summary}>{guide.summary}</Text>

          <View style={styles.stepsBox}>
            <Text style={styles.stepsLabel}>WHAT TO DO NEXT</Text>
            {guide.steps.map((stepText, idx) => (
              <View key={stepText} style={styles.stepRow}>
                <View style={styles.stepNum}>
                  <Text style={styles.stepNumText}>{idx + 1}</Text>
                </View>
                <Text style={styles.stepText}>{stepText}</Text>
              </View>
            ))}
          </View>

          <View style={styles.actionsRow}>
            {guide.actionLabel ? (
              <Pressable accessibilityRole="button" onPress={handleAction} style={styles.primaryBtn}>
                <Text style={styles.primaryBtnText}>{guide.actionLabel}</Text>
                <ArrowRight color="#FFFFFF" size={16} strokeWidth={2.4} />
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              onPress={onClose}
              style={[styles.dismissBtn, !guide.actionLabel && { flex: 1 }]}
            >
              <Text style={styles.dismissText}>{guide.actionLabel ? 'Dismiss' : 'Got it'}</Text>
            </Pressable>
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(7, 26, 20, 0.68)',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: spacing.lg,
    gap: 12,
    ...elevation.floating,
  },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconBadge: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { color: p.onSurface, fontSize: 18, fontWeight: '900' },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F1F5F3',
    alignItems: 'center',
    justifyContent: 'center',
  },
  summary: { color: p.onSurfaceVariant, fontSize: 13.5, lineHeight: 19, fontWeight: '600' },
  stepsBox: {
    backgroundColor: '#F6FBF5',
    borderWidth: 1,
    borderColor: '#DCEAE1',
    borderRadius: radii.lg,
    padding: 12,
    gap: 8,
  },
  stepsLabel: { color: p.primary, fontSize: 10.5, fontWeight: '900', letterSpacing: 0.9 },
  stepRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  stepNum: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: p.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepNumText: { color: '#FFFFFF', fontSize: 11, fontWeight: '900' },
  stepText: { flex: 1, color: p.onSurface, fontSize: 13, fontWeight: '600' },
  actionsRow: { flexDirection: 'row', gap: 8, marginTop: 2 },
  primaryBtn: {
    flex: 1.5,
    height: 46,
    borderRadius: radii.lg,
    backgroundColor: p.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
  dismissBtn: {
    flex: 1,
    height: 46,
    borderRadius: radii.lg,
    backgroundColor: '#F1F5F3',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dismissText: { color: p.onSurface, fontSize: 13.5, fontWeight: '800' },
});
