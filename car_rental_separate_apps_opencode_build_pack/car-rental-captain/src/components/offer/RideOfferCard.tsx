import * as Haptics from 'expo-haptics';
import { Check, Clock, Package, Sparkles, X } from 'lucide-react-native';
import { memo, useEffect } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { formatInrPaise } from '../../../../wheelhouse-shared';
import { useCaptainI18n } from '../../lib/language';
import {
  formatCommissionRate,
  formatOfferCommissionPreview,
  type OfferSlabPreviewView,
} from '../../lib/rewards-view';
import { colors, elevation, fonts, radii } from '../../theme/tokens';

const p = colors.light;

export type SharedRideOffer = {
  offerId: string;
  rideId: string;
  vehicleClass?: string;
  pickupArea?: string;
  pickupAreaLabel?: string;
  dropArea?: string;
  dropAreaLabel?: string;
  roadKm?: number;
  estimatedDurationMin?: number;
  pickupKmApprox?: number;
  pickupDistanceKm?: number;
  tripDistanceKm?: number;
  fareSubtotalPaise?: number;
  grossFarePaise?: number;
  lockedFarePaise?: number;
  farePaise?: number;
  commissionBps?: number;
  commissionPaise?: number;
  netEarningsPaise?: number;
  paymentMode?: string;
  expiresAt?: string;
  rideType?: string;
  isMock?: boolean;
  combined?: {
    combinedId?: string;
    jobId?: string;
    parcel?: {
      category?: string;
      weightKg?: number;
      description?: string;
      dropAreaLabel?: string;
    };
    payout?: {
      combinedPayoutPreviewPaise?: number;
      parcelPayoutPreviewPaise?: number;
    };
  };
  slabPreview?: OfferSlabPreviewView;
  rentalSnapshot?: {
    label?: string;
    includedHours?: number;
    includedMinutes?: number;
    includedKm?: number;
    baseFarePaise?: number;
    extraKmRatePaise?: number;
    extraMinRatePaise?: number;
  };
};

type RideOfferCardProps = {
  offer: SharedRideOffer;
  queueIndex: number;
  queueTotal: number;
  remainingSec: number;
  totalDurationSec?: number;
  accepting?: boolean;
  declining?: boolean;
  errorMsg?: string | null;
  onAccept: (offer: SharedRideOffer) => void;
  onReject: (offer: SharedRideOffer) => void;
};

function formatMode(mode?: string): string {
  const v = String(mode ?? 'online').toLowerCase();
  if (v === 'cash') return 'CASH';
  if (v === 'company_qr' || v === 'qr' || v === 'upi') return 'UPI QR';
  return 'ONLINE';
}

const SWIPE_REJECT_THRESHOLD = -110;

export const RideOfferCard = memo(function RideOfferCard({
  offer,
  queueIndex,
  queueTotal,
  remainingSec,
  totalDurationSec = 30,
  accepting = false,
  declining = false,
  errorMsg,
  onAccept,
  onReject,
}: RideOfferCardProps) {
  const { t } = useCaptainI18n();
  const translateX = useSharedValue(0);
  const progress = useSharedValue(Math.max(0, Math.min(1, remainingSec / totalDurationSec)));

  useEffect(() => {
    translateX.value = 0;
  }, [offer.offerId, translateX]);

  useEffect(() => {
    progress.value = withTiming(
      Math.max(0, Math.min(1, remainingSec / totalDurationSec)),
      { duration: 480, easing: Easing.linear },
    );
  }, [progress, remainingSec, totalDurationSec]);

  const triggerReject = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    onReject(offer);
  };

  const panGesture = Gesture.Pan()
    .activeOffsetX([-16, 16])
    .onUpdate((e) => {
      if (e.translationX < 0) {
        translateX.value = e.translationX;
      }
    })
    .onEnd((e) => {
      if (e.translationX < SWIPE_REJECT_THRESHOLD || e.velocityX < -650) {
        translateX.value = withTiming(-440, { duration: 210 }, (finished) => {
          if (finished) runOnJS(triggerReject)();
        });
      } else {
        translateX.value = withSpring(0, { damping: 18, stiffness: 220 });
      }
    });

  const cardAnimStyle = useAnimatedStyle(() => {
    const rotate = interpolate(translateX.value, [-260, 0, 120], [-10, 0, 3]);
    const scale = interpolate(translateX.value, [-260, 0, 120], [0.94, 1, 0.99]);
    const opacity = interpolate(translateX.value, [-340, 0], [0.2, 1]);
    return {
      transform: [
        { perspective: 900 },
        { translateX: translateX.value },
        { rotate: `${rotate}deg` },
        { scale },
      ],
      opacity,
    };
  });

  const rejectHintStyle = useAnimatedStyle(() => ({
    opacity: interpolate(translateX.value, [-130, -25, 0], [1, 0.35, 0]),
  }));

  const progressStyle = useAnimatedStyle(() => ({
    width: `${Math.round(progress.value * 100)}%`,
  }));

  const expired = Boolean(offer.expiresAt && remainingSec <= 0);
  const mode = formatMode(offer.paymentMode);
  const pickupDist = offer.pickupDistanceKm ?? offer.pickupKmApprox;
  const tripDist = offer.tripDistanceKm ?? offer.roadKm;
  const commissionPreview = formatOfferCommissionPreview(offer.slabPreview);
  const grossFarePaise =
    offer.grossFarePaise ?? offer.fareSubtotalPaise ?? offer.lockedFarePaise ?? offer.farePaise;
  const commissionPaise = offer.commissionPaise ?? commissionPreview?.commissionPaise;
  const commissionBps = offer.commissionBps ?? offer.slabPreview?.rateBps;
  const payout = offer.netEarningsPaise ?? offer.lockedFarePaise ?? offer.farePaise ?? 0;

  const timerColor = expired ? '#DC2626' : remainingSec <= 8 ? '#D97706' : p.primary;

  return (
    <GestureDetector gesture={panGesture}>
      <Animated.View style={[styles.card, cardAnimStyle]}>
        {/* Swipe-left reject overlay hint */}
        <Animated.View pointerEvents="none" style={[styles.rejectFlash, rejectHintStyle]}>
          <X color="#FFFFFF" size={20} strokeWidth={2.8} />
          <Text style={styles.rejectFlashText}>SKIP</Text>
        </Animated.View>

        {/* Smooth countdown bar */}
        <View style={styles.progressTrack}>
          <Animated.View
            style={[styles.progressFill, { backgroundColor: timerColor }, progressStyle]}
          />
        </View>

        {/* Top Badges + Queue + Timer */}
        <View style={styles.topRow}>
          <View style={styles.badges}>
            {offer.isMock ? (
              <View style={styles.mockPill}>
                <Text style={styles.mockText}>TEST</Text>
              </View>
            ) : null}
            <View style={styles.classPill}>
              <Sparkles color="#FCD34D" size={11} strokeWidth={2.5} />
              <Text style={styles.classText}>
                {offer.vehicleClass
                  ? offer.vehicleClass.replace(/_/g, ' ').toUpperCase()
                  : 'RIDE'}
              </Text>
            </View>
            <View style={[styles.modePill, mode === 'CASH' && styles.modeCash]}>
              <Text style={[styles.modeText, mode === 'CASH' && styles.modeTextCash]}>
                {mode}
              </Text>
            </View>
            {queueTotal > 1 ? (
              <View style={styles.queuePill}>
                <Text style={styles.queueText}>
                  {queueIndex + 1}/{queueTotal}
                </Text>
              </View>
            ) : null}
          </View>

          <View style={[styles.timerPill, { backgroundColor: timerColor }]}>
            <Clock color="#FFFFFF" size={11} strokeWidth={2.6} />
            <Text style={styles.timerText}>{expired ? 'EXPIRED' : `${remainingSec}s`}</Text>
          </View>
        </View>

        {/* Special tags */}
        {offer.rideType === 'rental' ? (
          <View style={styles.rentalTag}>
            <Text style={styles.rentalTagText}>
              HOURLY RENTAL
              {offer.rentalSnapshot?.includedHours
                ? ` · ${offer.rentalSnapshot.includedHours}h / ${offer.rentalSnapshot.includedKm ?? 0} km`
                : ''}
            </Text>
          </View>
        ) : null}

        {offer.combined?.parcel ? (
          <View style={styles.comboTag}>
            <Package color="#4338CA" size={13} strokeWidth={2.3} />
            <Text style={styles.comboTagText} numberOfLines={1}>
              COMBO PARCEL
              {offer.combined.parcel.weightKg ? ` · ${offer.combined.parcel.weightKg} kg` : ''}
            </Text>
          </View>
        ) : null}

        {/* Big Hero Net Earnings */}
        <View style={styles.earningsRow}>
          <View style={styles.earningsCopy}>
            <Text style={styles.earningsLabel}>NET EARNINGS</Text>
            <Text
              style={styles.earningsValue}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.78}
            >
              {formatInrPaise(payout)}
            </Text>
          </View>
          {typeof grossFarePaise === 'number' && typeof commissionPaise === 'number' ? (
            <View style={styles.feeChip}>
              <Text style={styles.feeChipTop}>
                Gross {formatInrPaise(grossFarePaise)}
              </Text>
              <Text style={styles.feeChipBot}>
                Fee {commissionBps ? formatCommissionRate(commissionBps) : ''} ·{' '}
                {formatInrPaise(commissionPaise)}
              </Text>
            </View>
          ) : null}
        </View>

        {/* Visual Pickup → Drop Route Rail */}
        <View style={styles.routeBox}>
          <View style={styles.railCol}>
            <View style={styles.dotPickup} />
            <View style={styles.railLine} />
            <View style={styles.dotDrop} />
          </View>
          <View style={styles.stopsCol}>
            <View style={styles.stopBlock}>
              <Text style={styles.stopLabel}>
                {t('pickup').toUpperCase()}
                {typeof pickupDist === 'number' ? ` · ${pickupDist.toFixed(1)} km` : ''}
              </Text>
              <Text style={styles.stopText} numberOfLines={1}>
                {offer.pickupAreaLabel || offer.pickupArea || 'Pickup point'}
              </Text>
            </View>
            <View style={styles.stopBlock}>
              <Text style={styles.stopLabel}>
                {t('drop').toUpperCase()}
                {typeof tripDist === 'number' ? ` · ${tripDist.toFixed(1)} km` : ''}
                {offer.estimatedDurationMin ? ` · ${offer.estimatedDurationMin} min` : ''}
              </Text>
              <Text style={styles.stopText} numberOfLines={1}>
                {offer.dropAreaLabel || offer.dropArea || 'Drop destination'}
              </Text>
            </View>
          </View>
        </View>

        {errorMsg ? <Text style={styles.errorText}>{errorMsg}</Text> : null}

        {/* Action Row: Reject (swipe left or tap) + One-Tap Accept */}
        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Reject ride offer"
            disabled={accepting || declining}
            onPress={() => {
              translateX.value = withTiming(-420, { duration: 190 }, (finished) => {
                if (finished) runOnJS(triggerReject)();
              });
            }}
            style={({ pressed }) => [styles.rejectBtn, pressed && styles.pressed]}
          >
            {declining ? (
              <ActivityIndicator color="#B91C1C" size="small" />
            ) : (
              <>
                <X color="#B91C1C" size={19} strokeWidth={2.6} />
                <Text style={styles.rejectText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.78}>{t('decline')}</Text>
              </>
            )}
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Accept ride offer for ${formatInrPaise(payout)}`}
            disabled={expired || accepting || declining}
            onPress={() => {
              void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
              translateX.value = withSpring(0, { damping: 14, stiffness: 260 });
              onAccept(offer);
            }}
            style={({ pressed }) => [
              styles.acceptBtn,
              expired && styles.btnDisabled,
              pressed && styles.pressed,
            ]}
          >
            {accepting ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <>
                <Check color="#FFFFFF" size={20} strokeWidth={2.8} />
                <Text style={styles.acceptText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.78}>{t('accept')}</Text>
              </>
            )}
          </Pressable>
        </View>
        <Text style={styles.swipeHint}>Swipe left to skip to next request</Text>
      </Animated.View>
    </GestureDetector>
  );
});

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 16,
    gap: 11,
    borderWidth: 1,
    borderColor: '#DDE6DF',
    overflow: 'hidden',
    ...elevation.floating,
  },
  rejectFlash: {
    position: 'absolute',
    top: 14,
    right: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#DC2626',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.full,
    zIndex: 10,
  },
  rejectFlashText: { color: '#FFFFFF', fontFamily: fonts.extrabold, fontSize: 11 },
  progressTrack: {
    height: 5,
    borderRadius: radii.full,
    backgroundColor: '#E5EBE6',
    overflow: 'hidden',
  },
  progressFill: { height: '100%', borderRadius: radii.full },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  badges: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 5, flex: 1 },
  mockPill: {
    backgroundColor: '#4F46E5',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: radii.full,
  },
  mockText: { color: '#FFFFFF', fontFamily: fonts.extrabold, fontSize: 9.5, letterSpacing: 0.6 },
  classPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#071A14',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radii.full,
  },
  classText: { color: '#FFFFFF', fontFamily: fonts.bold, fontSize: 10, letterSpacing: 0.5 },
  modePill: {
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radii.full,
  },
  modeCash: { backgroundColor: '#FEF3C7' },
  modeText: { color: p.primary, fontFamily: fonts.bold, fontSize: 10 },
  modeTextCash: { color: '#92400E' },
  queuePill: {
    backgroundColor: '#EEF2FF',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: radii.full,
  },
  queueText: { color: '#4338CA', fontFamily: fonts.extrabold, fontSize: 10 },
  timerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radii.full,
  },
  timerText: {
    color: '#FFFFFF',
    fontFamily: fonts.extrabold,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  rentalTag: {
    alignSelf: 'flex-start',
    backgroundColor: '#CCFBF1',
    borderWidth: 1,
    borderColor: '#14B8A6',
    borderRadius: radii.full,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  rentalTagText: { color: '#0F766E', fontFamily: fonts.bold, fontSize: 10.5 },
  comboTag: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#EEF2FF',
    borderWidth: 1,
    borderColor: '#C7D2FE',
    borderRadius: radii.full,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  comboTagText: { color: '#4338CA', fontFamily: fonts.bold, fontSize: 10.5 },
  earningsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  earningsCopy: { flex: 1 },
  earningsLabel: {
    color: p.onSurfaceVariant,
    fontFamily: fonts.bold,
    fontSize: 10,
    letterSpacing: 0.8,
  },
  earningsValue: {
    color: p.onBackground,
    fontFamily: fonts.extrabold,
    fontSize: 34,
    lineHeight: 39,
    fontVariant: ['tabular-nums'],
  },
  feeChip: {
    backgroundColor: '#F3F7F4',
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: '#E1EAE3',
    paddingHorizontal: 10,
    paddingVertical: 6,
    alignItems: 'flex-end',
  },
  feeChipTop: { fontFamily: fonts.semibold, fontSize: 11, color: p.onSurfaceVariant },
  feeChipBot: { fontFamily: fonts.bold, fontSize: 11, color: p.primary },
  routeBox: {
    flexDirection: 'row',
    backgroundColor: '#F6FAF7',
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: '#E2EBE5',
    padding: 12,
    gap: 10,
  },
  railCol: { alignItems: 'center', paddingTop: 4, width: 14 },
  dotPickup: { width: 10, height: 10, borderRadius: 5, backgroundColor: '#10B981' },
  railLine: { width: 2, flex: 1, backgroundColor: '#CBD5E1', marginVertical: 4 },
  dotDrop: { width: 10, height: 10, borderRadius: 2, backgroundColor: '#071A14' },
  stopsCol: { flex: 1, gap: 10 },
  stopBlock: { gap: 1 },
  stopLabel: {
    fontFamily: fonts.bold,
    fontSize: 10,
    color: p.onSurfaceVariant,
    letterSpacing: 0.5,
  },
  stopText: { fontFamily: fonts.bold, fontSize: 14, color: p.onBackground },
  errorText: { fontFamily: fonts.semibold, fontSize: 12, color: '#B91C1C' },
  actions: { flexDirection: 'row', gap: 10, marginTop: 2 },
  rejectBtn: {
    flex: 1,
    minHeight: 52,
    borderRadius: radii.full,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  rejectText: { color: '#B91C1C', fontFamily: fonts.extrabold, fontSize: 14.5 },
  acceptBtn: {
    flex: 1.7,
    minHeight: 52,
    borderRadius: radii.full,
    backgroundColor: p.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  acceptText: { color: '#FFFFFF', fontFamily: fonts.extrabold, fontSize: 15.5 },
  pressed: { opacity: 0.84, transform: [{ scale: 0.97 }] },
  btnDisabled: { opacity: 0.45 },
  swipeHint: {
    textAlign: 'center',
    fontFamily: fonts.medium,
    fontSize: 11,
    color: p.outline,
  },
});
