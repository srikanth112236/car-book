import { Image } from 'expo-image';
import { router } from 'expo-router';
import { ArrowLeft, MoreHorizontal, ScanLine } from 'lucide-react-native';
import { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, { FadeInDown, ZoomIn } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  PARCEL_ASSETS,
  PARCEL_COLORS,
  PARCEL_RADIUS,
  PARCEL_SHADOWS,
} from '../../components/parcel/parcelTheme';
import { useI18n } from '../../lib/i18n';

export default function TrackOrderScreen() {
  const { t } = useI18n();
  const [trackingId, setTrackingId] = useState('');

  const handleTrack = () => {
    const clean = trackingId.trim();
    if (!clean) return;
    router.push(`/parcel/${encodeURIComponent(clean)}` as const);
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go back"
          onPress={() => router.back()}
          style={styles.iconBtn}
        >
          <ArrowLeft color={PARCEL_COLORS.textPrimary} size={22} strokeWidth={2.2} />
        </Pressable>
        <Text style={styles.headerTitle}>Track Order</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="More options"
          onPress={() => router.push('/(tabs)/parcel' as const)}
          style={styles.iconBtn}
        >
          <MoreHorizontal color={PARCEL_COLORS.textPrimary} size={20} strokeWidth={2.2} />
        </Pressable>
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <Animated.View entering={ZoomIn.duration(360)} style={styles.heroWrap}>
            <Image
              source={PARCEL_ASSETS.boxPin}
              style={styles.heroImg}
              contentFit="contain"
              transition={200}
            />
          </Animated.View>

          <Animated.View entering={FadeInDown.delay(70).duration(300)} style={styles.copyBlock}>
            <Text style={styles.title}>{t('trackYourParcel')}</Text>
            <Text style={styles.subtitle}>{t('trackSubtitle')}</Text>
          </Animated.View>

          <Animated.View entering={FadeInDown.delay(120).duration(300)} style={styles.formBlock}>
            <View style={styles.inputPill}>
              <TextInput
                style={styles.input}
                placeholder={t('enterTrackingId')}
                placeholderTextColor={PARCEL_COLORS.textTertiary}
                value={trackingId}
                onChangeText={setTrackingId}
                onSubmitEditing={handleTrack}
                returnKeyType="search"
                autoCapitalize="characters"
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Scan QR code"
                onPress={() => router.push('/parcel/scan' as const)}
                style={styles.qrChip}
              >
                <ScanLine color={PARCEL_COLORS.textPrimary} size={18} strokeWidth={2.2} />
              </Pressable>
            </View>

            <Pressable
              accessibilityRole="button"
              disabled={!trackingId.trim()}
              onPress={handleTrack}
              style={({ pressed }) => [
                styles.primaryBtn,
                !trackingId.trim() && styles.btnDisabled,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.primaryBtnText}>Track Now</Text>
            </Pressable>

            <View style={styles.orRow}>
              <View style={styles.orLine} />
              <View style={styles.orPill}>
                <Text style={styles.orText}>OR</Text>
              </View>
              <View style={styles.orLine} />
            </View>

            <Pressable
              accessibilityRole="button"
              onPress={() => router.push('/parcel/scan' as const)}
              style={({ pressed }) => [styles.scanBtn, pressed && styles.pressed]}
            >
              <ScanLine color={PARCEL_COLORS.textPrimary} size={18} strokeWidth={2.2} />
              <Text style={styles.scanBtnText}>Scan QR Code</Text>
            </Pressable>
          </Animated.View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: PARCEL_COLORS.white,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    color: PARCEL_COLORS.textPrimary,
    fontSize: 16.5,
    fontWeight: '800',
  },
  scroll: {
    flexGrow: 1,
    paddingHorizontal: 22,
    paddingBottom: 28,
    justifyContent: 'center',
    gap: 20,
  },
  heroWrap: {
    height: 220,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroImg: {
    width: 240,
    height: 210,
  },
  copyBlock: {
    alignItems: 'center',
    gap: 8,
  },
  title: {
    color: PARCEL_COLORS.textPrimary,
    fontSize: 24,
    fontWeight: '800',
  },
  subtitle: {
    color: PARCEL_COLORS.textSecondary,
    fontSize: 13.5,
    lineHeight: 20,
    textAlign: 'center',
    maxWidth: 270,
  },
  formBlock: {
    gap: 14,
    marginTop: 6,
  },
  inputPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: PARCEL_COLORS.surface,
    borderRadius: PARCEL_RADIUS.pill,
    paddingLeft: 18,
    paddingRight: 7,
    height: 54,
    borderWidth: 1,
    borderColor: PARCEL_COLORS.border,
  },
  input: {
    flex: 1,
    color: PARCEL_COLORS.textPrimary,
    fontSize: 14.5,
    fontWeight: '600',
    paddingVertical: 8,
  },
  qrChip: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: PARCEL_COLORS.white,
    alignItems: 'center',
    justifyContent: 'center',
    ...PARCEL_SHADOWS.card,
  },
  primaryBtn: {
    height: 54,
    borderRadius: PARCEL_RADIUS.pill,
    backgroundColor: PARCEL_COLORS.obsidian,
    alignItems: 'center',
    justifyContent: 'center',
    ...PARCEL_SHADOWS.card,
  },
  primaryBtnText: {
    color: PARCEL_COLORS.white,
    fontSize: 15,
    fontWeight: '800',
  },
  btnDisabled: {
    opacity: 0.45,
  },
  orRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginVertical: 2,
  },
  orLine: {
    flex: 1,
    height: 1,
    backgroundColor: PARCEL_COLORS.border,
  },
  orPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: PARCEL_RADIUS.pill,
    backgroundColor: PARCEL_COLORS.surface,
  },
  orText: {
    color: PARCEL_COLORS.textSecondary,
    fontSize: 10.5,
    fontWeight: '800',
  },
  scanBtn: {
    height: 54,
    borderRadius: PARCEL_RADIUS.pill,
    backgroundColor: PARCEL_COLORS.white,
    borderWidth: 1,
    borderColor: PARCEL_COLORS.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    ...PARCEL_SHADOWS.card,
  },
  scanBtnText: {
    color: PARCEL_COLORS.textPrimary,
    fontSize: 15,
    fontWeight: '800',
  },
  pressed: {
    opacity: 0.9,
    transform: [{ scale: 0.985 }],
  },
});
