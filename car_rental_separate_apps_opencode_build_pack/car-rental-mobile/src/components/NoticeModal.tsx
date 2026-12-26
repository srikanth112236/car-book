import { AlertCircle, CheckCircle2, Info } from 'lucide-react-native';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, ZoomIn } from 'react-native-reanimated';
import { colors, radii, spacing } from '../theme/tokens';

const p = colors.light;

export type NoticeTone = 'error' | 'warning' | 'success' | 'info';

type Props = {
  visible: boolean;
  tone?: NoticeTone;
  title: string;
  message: string;
  primaryLabel?: string;
  onPrimary?: () => void;
  secondaryLabel?: string;
  onSecondary?: () => void;
  onClose: () => void;
};

/**
 * Clean interactive modal for errors, booking warnings, and confirmations.
 * Keeps raw technical error strings out of inline layouts.
 */
export function NoticeModal({
  visible,
  tone = 'error',
  title,
  message,
  primaryLabel = 'Okay',
  onPrimary,
  secondaryLabel,
  onSecondary,
  onClose,
}: Props) {
  const accent =
    tone === 'success'
      ? p.primary
      : tone === 'warning'
        ? '#B45309'
        : tone === 'info'
          ? '#0F766E'
          : p.error;

  const bgTint =
    tone === 'success'
      ? p.secondaryContainer
      : tone === 'warning'
        ? '#FEF3C7'
        : tone === 'info'
          ? '#CCFBF1'
          : p.errorContainer;

  const Icon =
    tone === 'success'
      ? CheckCircle2
      : tone === 'info'
        ? Info
        : AlertCircle;

  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={onClose}>
      <Animated.View entering={FadeIn.duration(160)} style={styles.backdrop}>
        <Animated.View entering={ZoomIn.duration(220)} style={styles.card}>
          <View style={[styles.iconBadge, { backgroundColor: bgTint }]}>
            <Icon color={accent} size={28} />
          </View>

          <Text style={styles.title}>{title}</Text>
          <Text style={styles.message}>{message}</Text>

          <View style={styles.actions}>
            {secondaryLabel ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  onSecondary?.();
                  onClose();
                }}
                style={styles.secondaryBtn}
              >
                <Text style={styles.secondaryText}>{secondaryLabel}</Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                onPrimary?.();
                onClose();
              }}
              style={[styles.primaryBtn, { backgroundColor: tone === 'error' ? p.primary : accent }]}
            >
              <Text style={styles.primaryText}>{primaryLabel}</Text>
            </Pressable>
          </View>
        </Animated.View>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(16, 20, 18, 0.5)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.section,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: spacing.xl,
    alignItems: 'center',
    gap: spacing.sm,
  },
  iconBadge: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  title: {
    fontSize: 19,
    fontWeight: '800',
    color: p.onBackground,
    textAlign: 'center',
  },
  message: {
    fontSize: 14,
    color: p.onSurfaceVariant,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: spacing.xs,
  },
  actions: {
    flexDirection: 'row',
    gap: spacing.sm,
    width: '100%',
    marginTop: spacing.xs,
  },
  secondaryBtn: {
    flex: 1,
    minHeight: 48,
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryText: { fontSize: 14, fontWeight: '700', color: p.onSurface },
  primaryBtn: {
    flex: 1,
    minHeight: 48,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryText: { fontSize: 14, fontWeight: '700', color: '#FFFFFF' },
});
