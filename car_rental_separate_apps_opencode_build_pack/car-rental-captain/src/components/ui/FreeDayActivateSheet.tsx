import { useMutation, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { CheckCircle2, Gift, X } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInUp, useReducedMotion } from 'react-native-reanimated';
import { formatInrPaise } from '../../../../wheelhouse-shared';
import { api, newIdempotencyKey } from '../../api/client';
import { freeDayExpiryLabel } from '../../lib/rewards-view';
import { captainTheme, colors, elevation, fonts, radii, spacing } from '../../theme/tokens';
import { PrimaryButton, SecondaryButton } from './Primitives';

const p = colors.light;

export type FreeDayActivationResult = {
  ok?: boolean;
  replayed?: boolean;
  retroRefundPaise?: number;
  activation?: {
    activationId?: string;
    istDate?: string;
    commissionSavedPaise?: number;
  };
};

/**
 * Confirm sheet for activating one commission-free day credit for today IST.
 *
 * Uses a stable Idempotency-Key per user intent (reused on retry, rotated after
 * close/success). Server response is authoritative — no optimistic money state.
 */
export function FreeDayActivateSheet({
  visible,
  availableCount,
  nextExpiresAt,
  istDate,
  onClose,
  onActivated,
}: {
  visible: boolean;
  availableCount: number;
  nextExpiresAt?: string;
  istDate?: string;
  onClose: () => void;
  onActivated?: (result: FreeDayActivationResult) => void;
}) {
  const qc = useQueryClient();
  const reduceMotion = useReducedMotion();
  const [result, setResult] = useState<FreeDayActivationResult | null>(null);
  const keyRef = useRef(newIdempotencyKey());

  const mutation = useMutation({
    mutationFn: () =>
      api<FreeDayActivationResult>('/rider/rewards/free-day/activate', {
        method: 'POST',
        idempotencyKey: keyRef.current,
        body: {},
      }),
    onSuccess: (res) => {
      setResult(res ?? { ok: true });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      void qc.invalidateQueries({ queryKey: ['captain-rewards'] });
      void qc.invalidateQueries({ queryKey: ['captain-commission'] });
      void qc.invalidateQueries({ queryKey: ['captain-finance-summary'] });
      void qc.invalidateQueries({ queryKey: ['captain-ledger'] });
      onActivated?.(res);
    },
    onError: () => {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined);
    },
  });

  const handleClose = () => {
    if (mutation.isPending) return;
    setResult(null);
    mutation.reset();
    keyRef.current = newIdempotencyKey();
    onClose();
  };

  const success = Boolean(result?.ok);
  const refundPaise = Math.max(0, Number(result?.retroRefundPaise) || 0);
  const savedPaise = Math.max(
    0,
    Number(result?.activation?.commissionSavedPaise) || refundPaise,
  );
  const canActivate = availableCount > 0 && !mutation.isPending;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={handleClose}>
      <View style={styles.root}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close confirm sheet"
          onPress={handleClose}
          style={styles.backdrop}
        />
        <Animated.View
          entering={reduceMotion ? undefined : FadeInUp.duration(220)}
          style={styles.sheet}
          accessibilityViewIsModal
        >
          <View style={styles.grabber} />
          <View style={styles.head}>
            <View style={[styles.iconBox, success && styles.iconBoxSuccess]}>
              {success ? (
                <CheckCircle2 color="#047857" size={21} strokeWidth={2.4} />
              ) : (
                <Gift color={p.primary} size={21} strokeWidth={2.3} />
              )}
            </View>
            <Text style={styles.title}>
              {success ? 'Free day activated' : 'Activate 0% commission today?'}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close"
              onPress={handleClose}
              disabled={mutation.isPending}
              style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
            >
              <X color={p.onSurface} size={18} strokeWidth={2.4} />
            </Pressable>
          </View>

          {success ? (
            <>
              <Text style={styles.body}>
                {result?.activation?.istDate || istDate || 'Today'} · 0% commission on every trip
                you complete today.
              </Text>
              {savedPaise > 0 ? (
                <View style={styles.savedBox}>
                  <Text style={styles.savedLabel}>COMMISSION REFUNDED / SAVED TODAY</Text>
                  <Text style={styles.savedValue}>{formatInrPaise(savedPaise)}</Text>
                  {refundPaise > 0 ? (
                    <Text style={styles.savedSub}>
                      {formatInrPaise(refundPaise)} refunded for trips already completed today.
                    </Text>
                  ) : null}
                </View>
              ) : (
                <Text style={styles.hint}>
                  Every trip you complete today will now be charged 0% commission.
                </Text>
              )}
              <PrimaryButton label="Done" onPress={handleClose} />
            </>
          ) : (
            <>
              <Text style={styles.body}>
                Every trip completed today (IST) gets 0% commission. Earlier trips today are
                refunded automatically.
              </Text>
              <View style={styles.creditRow}>
                <Text style={styles.creditLabel}>Available credits</Text>
                <Text style={styles.creditValue}>
                  {availableCount}
                  {nextExpiresAt ? ` · ${freeDayExpiryLabel(nextExpiresAt)}` : ''}
                </Text>
              </View>
              <Text style={styles.hint}>
                Credits expire 90 days after grant. One credit can be activated per IST day.
              </Text>
              {mutation.error ? (
                <Text style={styles.errorText}>{(mutation.error as Error).message}</Text>
              ) : null}
              <PrimaryButton
                label={
                  mutation.isPending
                    ? 'Activating…'
                    : canActivate
                      ? 'Activate today → 0% commission'
                      : 'No credits available'
                }
                loading={mutation.isPending}
                disabled={!canActivate}
                onPress={() => mutation.mutate()}
              />
              <SecondaryButton
                label="Not now"
                disabled={mutation.isPending}
                onPress={handleClose}
              />
            </>
          )}
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: 'rgba(7, 26, 20, 0.58)',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  backdrop: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  sheet: {
    width: '100%',
    maxWidth: 520,
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    paddingHorizontal: spacing.lg,
    paddingTop: 10,
    paddingBottom: 28,
    gap: 12,
    borderTopWidth: 1,
    borderColor: captainTheme.borderHairline,
    ...elevation.floating,
  },
  grabber: {
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#D1D9D3',
    alignSelf: 'center',
    marginBottom: 4,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBoxSuccess: { backgroundColor: '#D1FAE5' },
  title: { flex: 1, fontFamily: fonts.extrabold, color: p.onSurface, fontSize: 16.5 },
  closeBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: captainTheme.surfaceMuted,
  },
  pressed: { opacity: 0.78, transform: [{ scale: 0.97 }] },
  body: {
    fontFamily: fonts.medium,
    color: p.onSurfaceVariant,
    fontSize: 13.5,
    lineHeight: 19,
  },
  creditRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: captainTheme.surfaceMuted,
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    borderRadius: radii.md,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  creditLabel: { fontFamily: fonts.semibold, color: p.onSurfaceVariant, fontSize: 12.5 },
  creditValue: {
    fontFamily: fonts.extrabold,
    color: p.onBackground,
    fontSize: 13.5,
    fontVariant: ['tabular-nums'],
  },
  savedBox: {
    backgroundColor: '#F0FDF4',
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    padding: 12,
    gap: 2,
  },
  savedLabel: {
    fontFamily: fonts.extrabold,
    color: '#047857',
    fontSize: 10,
    letterSpacing: 0.6,
  },
  savedValue: {
    fontFamily: fonts.extrabold,
    color: '#047857',
    fontSize: 22,
    fontVariant: ['tabular-nums'],
  },
  savedSub: { fontFamily: fonts.medium, color: p.onSurfaceVariant, fontSize: 12 },
  hint: {
    fontFamily: fonts.medium,
    color: p.onSurfaceVariant,
    fontSize: 12,
    lineHeight: 17,
  },
  errorText: { fontFamily: fonts.bold, color: '#B91C1C', fontSize: 12.5 },
});
