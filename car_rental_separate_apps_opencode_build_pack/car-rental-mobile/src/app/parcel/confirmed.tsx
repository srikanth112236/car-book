import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { X } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInDown, ZoomIn } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatInrPaise } from '../../../../wheelhouse-shared';
import {
  PARCEL_ASSETS,
  PARCEL_COLORS,
  PARCEL_RADIUS,
  PARCEL_SHADOWS,
} from '../../components/parcel/parcelTheme';
import { ASSETS_3D } from '../../constants/assets3d';
import { useI18n } from '../../lib/i18n';
import { fonts } from '../../theme/tokens';

function formatTrackingTag(raw?: string): string {
  const clean = (raw || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (!clean) return '#PARCEL';
  return `#${clean.length > 10 ? clean.slice(-10) : clean}`;
}

export default function ParcelConfirmedScreen() {
  const { t } = useI18n();
  const params = useLocalSearchParams<{
    id?: string;
    totalPaise?: string;
    paymentStatus?: string;
    paymentMode?: string;
    providerOrderId?: string;
  }>();
  const jobId = typeof params.id === 'string' ? params.id : '';
  const totalNum = params.totalPaise ? Number(params.totalPaise) : 0;
  const paymentStatus = String(params.paymentStatus || 'pending').toLowerCase();
  const paymentMode = String(params.paymentMode || 'prepaid').toLowerCase();
  const isPaid =
    paymentStatus === 'paid' || paymentStatus === 'captured' || paymentStatus === 'succeeded';
  const isCod = paymentMode === 'cod';

  const handleClose = () => {
    router.replace('/(tabs)/parcel' as const);
  };

  const handleOk = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    if (jobId) {
      router.replace(`/parcel/${encodeURIComponent(jobId)}` as const);
      return;
    }
    router.replace('/(tabs)/parcel' as const);
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      {/* Dark top backdrop with curved white sheet & notch X button */}
      <View style={styles.darkTop} />

      <View style={styles.sheet}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close confirmation"
          onPress={handleClose}
          style={({ pressed }) => [styles.notchClose, pressed && styles.pressed]}
        >
          <X color={PARCEL_COLORS.white} size={18} strokeWidth={2.6} />
        </Pressable>

        <View style={styles.content}>
          <Animated.View entering={ZoomIn.duration(360)} style={styles.mascotWrap}>
            <Image
              source={PARCEL_ASSETS.confirmedMascot}
              style={styles.mascot}
              contentFit="contain"
              transition={200}
            />
          </Animated.View>

          <Animated.View entering={FadeInDown.delay(90).duration(320)} style={styles.copyBlock}>
            <Image
              source={ASSETS_3D.bonus.thumbsUp}
              style={styles.thumbsIcon}
              contentFit="contain"
            />
            <Text style={styles.title}>
              {isPaid ? t('paymentConfirmed') : t('parcelBooked')}
            </Text>

            <View style={styles.idPill}>
              <Text style={styles.idPillText}>{formatTrackingTag(jobId)}</Text>
            </View>

            {totalNum > 0 ? (
              <Text style={styles.amountText}>
                {isPaid
                  ? `Paid ${formatInrPaise(totalNum)}`
                  : isCod
                    ? `COD Due ${formatInrPaise(totalNum)}`
                    : `Amount Due ${formatInrPaise(totalNum)}`}
              </Text>
            ) : null}

            <Text style={styles.subtitle}>
              {isPaid
                ? 'Pilot search started. Track live\nstatus in the app.'
                : isCod
                  ? 'Pay the Pilot on delivery.\nSearching for a nearby Kwiqdo Pilot.'
                  : 'Searching for a nearby Kwiqdo Pilot.\nPayment status is pending.'}
            </Text>
          </Animated.View>

          <Animated.View entering={FadeInDown.delay(160).duration(300)} style={styles.btnWrap}>
            <Pressable
              accessibilityRole="button"
              onPress={handleOk}
              style={({ pressed }) => [styles.okBtn, pressed && styles.pressed]}
            >
              <Text style={styles.okBtnText}>{t('trackParcel')}</Text>
            </Pressable>
          </Animated.View>
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: PARCEL_COLORS.obsidian,
  },
  darkTop: {
    height: 68,
    backgroundColor: PARCEL_COLORS.obsidian,
  },
  sheet: {
    flex: 1,
    backgroundColor: PARCEL_COLORS.white,
    borderTopLeftRadius: PARCEL_RADIUS.heroBottom,
    borderTopRightRadius: PARCEL_RADIUS.heroBottom,
    alignItems: 'center',
    paddingHorizontal: 28,
  },
  notchClose: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: PARCEL_COLORS.obsidian,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: -22,
    borderWidth: 4,
    borderColor: PARCEL_COLORS.white,
    ...PARCEL_SHADOWS.floating,
  },
  content: {
    flex: 1,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 20,
    paddingBottom: 32,
  },
  mascotWrap: {
    width: 230,
    height: 200,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mascot: {
    width: '100%',
    height: '100%',
  },
  copyBlock: {
    alignItems: 'center',
    gap: 12,
  },
  thumbsIcon: {
    width: 44,
    height: 44,
    borderRadius: 12,
    marginBottom: 4,
  },
  title: {
    color: PARCEL_COLORS.textPrimary,
    fontSize: 24,
    fontFamily: fonts.extrabold,
    textAlign: 'center',
    lineHeight: 30,
  },
  idPill: {
    backgroundColor: PARCEL_COLORS.surface,
    paddingHorizontal: 18,
    paddingVertical: 9,
    borderRadius: PARCEL_RADIUS.md,
  },
  idPillText: {
    color: PARCEL_COLORS.textPrimary,
    fontSize: 15,
    fontFamily: fonts.extrabold,
    letterSpacing: 0.6,
    fontVariant: ['tabular-nums'],
  },
  amountText: {
    color: PARCEL_COLORS.success,
    fontSize: 13.5,
    fontFamily: fonts.extrabold,
  },
  subtitle: {
    color: PARCEL_COLORS.textSecondary,
    fontSize: 13.5,
    lineHeight: 20,
    textAlign: 'center',
    fontFamily: fonts.medium,
  },
  btnWrap: {
    width: '100%',
    alignItems: 'center',
    marginTop: 4,
  },
  okBtn: {
    width: 164,
    height: 48,
    borderRadius: PARCEL_RADIUS.pill,
    backgroundColor: PARCEL_COLORS.obsidian,
    alignItems: 'center',
    justifyContent: 'center',
    ...PARCEL_SHADOWS.card,
  },
  okBtnText: {
    color: PARCEL_COLORS.white,
    fontSize: 14.5,
    fontFamily: fonts.extrabold,
  },
  pressed: {
    opacity: 0.9,
    transform: [{ scale: 0.97 }],
  },
});
