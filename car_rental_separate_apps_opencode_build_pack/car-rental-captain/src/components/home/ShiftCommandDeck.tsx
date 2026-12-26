import * as Haptics from 'expo-haptics';
import { Power, X } from 'lucide-react-native';
import { memo, useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { fonts, radii } from '../../theme/tokens';

export type WorkMode = 'rides_only' | 'parcel_only' | 'both';

const WORK_MODES: { id: WorkMode; label: string }[] = [
  { id: 'rides_only', label: 'Rides' },
  { id: 'parcel_only', label: 'Parcel' },
  { id: 'both', label: 'Both' },
];

const INK = '#0B1712';
const INK_MUTED = '#4F5E57';
const ACCENT = '#005D42';

type ShiftCommandDeckProps = {
  isOnline: boolean;
  status: string;
  workMode: WorkMode;
  acceptsHourlyRentals: boolean;
  rentalPending: boolean;
  shiftPending: boolean;
  statusError: string | null;
  onDismissError?: () => void;
  onChangeWorkMode: (mode: WorkMode) => void;
  onToggleHourlyRentals: (next: boolean) => void;
  onPrimaryShiftAction: () => void;
  onGoOffline: () => void;
};

export const ShiftCommandDeck = memo(function ShiftCommandDeck({
  isOnline,
  status,
  workMode,
  acceptsHourlyRentals,
  rentalPending,
  shiftPending,
  statusError,
  onDismissError,
  onChangeWorkMode,
  onToggleHourlyRentals,
  onPrimaryShiftAction,
  onGoOffline,
}: ShiftCommandDeckProps) {
  const [confirmOffline, setConfirmOffline] = useState(false);
  const isPaused = status === 'paused';

  const statusLabel = isOnline ? 'Online' : isPaused ? 'Paused' : 'Offline';
  const statusSub = isOnline
    ? 'GPS live · Receiving offers'
    : isPaused
      ? 'Tap Resume to receive offers'
      : 'Ready when you are';

  const handleModePress = useCallback(
    (mode: WorkMode) => {
      void Haptics.selectionAsync().catch(() => {});
      onChangeWorkMode(mode);
    },
    [onChangeWorkMode],
  );

  const handleRentalPress = useCallback(() => {
    if (rentalPending) return;
    void Haptics.selectionAsync().catch(() => {});
    onToggleHourlyRentals(!acceptsHourlyRentals);
  }, [acceptsHourlyRentals, onToggleHourlyRentals, rentalPending]);

  const handlePrimary = useCallback(() => {
    setConfirmOffline(false);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    onPrimaryShiftAction();
  }, [onPrimaryShiftAction]);

  const handleConfirmOffline = useCallback(() => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    setConfirmOffline(false);
    onGoOffline();
  }, [onGoOffline]);

  return (
    <View style={styles.card}>
      {/* Row 1: Compact Status + Primary Action */}
      <View style={styles.topRow}>
        <View style={styles.statusCol}>
          <View style={styles.statusLine}>
            <View
              style={[
                styles.statusDot,
                isOnline ? styles.dotOnline : isPaused ? styles.dotPaused : styles.dotOffline,
              ]}
            />
            <Text style={styles.statusTitle}>{statusLabel}</Text>
          </View>
          <Text style={styles.statusSub} numberOfLines={1}>
            {statusSub}
          </Text>
        </View>

        <View style={styles.ctaRow}>
          {isOnline || isPaused ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Go offline"
              hitSlop={6}
              disabled={shiftPending}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => {});
                setConfirmOffline((v) => !v);
              }}
              style={({ pressed }) => [
                styles.offlineIconBtn,
                confirmOffline && styles.offlineIconBtnActive,
                pressed && styles.pressed,
              ]}
            >
              <Power color={confirmOffline ? '#B91C1C' : INK_MUTED} size={16} strokeWidth={2.3} />
            </Pressable>
          ) : null}

          <Pressable
            accessibilityRole="button"
            disabled={shiftPending}
            onPress={handlePrimary}
            style={({ pressed }) => [
              styles.primaryBtn,
              isOnline && styles.primaryBtnOnline,
              shiftPending && styles.btnDisabled,
              pressed && styles.pressed,
            ]}
          >
            {shiftPending ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <Text style={styles.primaryBtnText}>
                {isOnline ? 'Pause' : isPaused ? 'Resume' : 'Go Online'}
              </Text>
            )}
          </Pressable>
        </View>
      </View>

      {/* Inline 1-tap Offline Confirm */}
      {confirmOffline ? (
        <View style={styles.confirmRow}>
          <Text style={styles.confirmText}>End shift &amp; go offline?</Text>
          <View style={styles.confirmActions}>
            <Pressable
              hitSlop={8}
              onPress={() => setConfirmOffline(false)}
              style={styles.confirmCancel}
            >
              <Text style={styles.confirmCancelText}>Cancel</Text>
            </Pressable>
            <Pressable
              hitSlop={8}
              onPress={handleConfirmOffline}
              style={styles.confirmYes}
            >
              <Text style={styles.confirmYesText}>Offline</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {/* Row 2: Compact Work Mode + Hourly Rentals Toggle */}
      <View style={styles.modeRow}>
        <View style={styles.segmentWrap} accessibilityRole="tablist">
          {WORK_MODES.map((m) => {
            const active = workMode === m.id;
            return (
              <Pressable
                key={m.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                hitSlop={4}
                onPress={() => handleModePress(m.id)}
                style={[styles.segmentBtn, active && styles.segmentBtnActive]}
              >
                <Text style={[styles.segmentText, active && styles.segmentTextActive]}>
                  {m.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <Pressable
          accessibilityRole="switch"
          accessibilityState={{ checked: acceptsHourlyRentals }}
          hitSlop={4}
          disabled={rentalPending}
          onPress={handleRentalPress}
          style={({ pressed }) => [
            styles.rentalPill,
            acceptsHourlyRentals && styles.rentalPillActive,
            pressed && styles.pressed,
          ]}
        >
          <View style={[styles.rentalDot, acceptsHourlyRentals && styles.rentalDotActive]} />
          <Text style={[styles.rentalText, acceptsHourlyRentals && styles.rentalTextActive]}>
            Rentals
          </Text>
        </Pressable>
      </View>

      {statusError ? (
        <View style={styles.errorStrip} accessibilityRole="alert">
          <Text style={styles.errorText} numberOfLines={2}>
            {statusError}
          </Text>
          {onDismissError ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Dismiss error"
              hitSlop={10}
              onPress={onDismissError}
            >
              <X color="#B91C1C" size={14} strokeWidth={2.4} />
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E9E4',
    padding: 11,
    gap: 9,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  statusCol: { flex: 1, gap: 1 },
  statusLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  dotOnline: { backgroundColor: '#10B981' },
  dotPaused: { backgroundColor: '#F59E0B' },
  dotOffline: { backgroundColor: '#94A3B8' },
  statusTitle: { fontFamily: fonts.extrabold, fontSize: 15, color: INK, letterSpacing: -0.2 },
  statusSub: { fontFamily: fonts.medium, fontSize: 11.5, color: INK_MUTED },
  ctaRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  offlineIconBtn: {
    width: 38,
    height: 38,
    borderRadius: 11,
    backgroundColor: '#F4F7F5',
    borderWidth: 1,
    borderColor: '#DDE5E0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  offlineIconBtnActive: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FCA5A5',
  },
  primaryBtn: {
    height: 40,
    minWidth: 98,
    paddingHorizontal: 16,
    borderRadius: 11,
    backgroundColor: ACCENT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnOnline: {
    backgroundColor: INK,
  },
  primaryBtnText: {
    fontFamily: fonts.extrabold,
    fontSize: 13.5,
    color: '#FFFFFF',
  },
  btnDisabled: { opacity: 0.55 },
  pressed: { opacity: 0.84, transform: [{ scale: 0.98 }] },
  confirmRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    gap: 8,
  },
  confirmText: { fontFamily: fonts.bold, fontSize: 11.5, color: '#991B1B' },
  confirmActions: { flexDirection: 'row', gap: 6 },
  confirmCancel: {
    height: 28,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DDE5E0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmCancelText: { fontFamily: fonts.bold, fontSize: 11, color: INK_MUTED },
  confirmYes: {
    height: 28,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: '#DC2626',
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmYesText: { fontFamily: fonts.extrabold, fontSize: 11, color: '#FFFFFF' },
  modeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  segmentWrap: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: '#F2F5F3',
    borderRadius: 10,
    padding: 3,
    borderWidth: 1,
    borderColor: '#DDE5E0',
  },
  segmentBtn: {
    flex: 1,
    height: 30,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentBtnActive: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DDE5E0',
  },
  segmentText: { fontFamily: fonts.bold, fontSize: 12, color: INK_MUTED },
  segmentTextActive: { color: ACCENT },
  rentalPill: {
    height: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    borderRadius: radii.full,
    backgroundColor: '#F4F7F5',
    borderWidth: 1,
    borderColor: '#DDE5E0',
  },
  rentalPillActive: {
    backgroundColor: '#EBF5F0',
    borderColor: ACCENT,
  },
  rentalDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#94A39B',
  },
  rentalDotActive: { backgroundColor: ACCENT },
  rentalText: { fontFamily: fonts.bold, fontSize: 11.5, color: INK_MUTED },
  rentalTextActive: { color: ACCENT },
  errorStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  errorText: { flex: 1, fontFamily: fonts.semibold, fontSize: 11.5, color: '#B91C1C' },
});
