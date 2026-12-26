import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ArrowLeft, ShieldCheck, Sparkles } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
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
import Animated, {
  Easing,
  FadeInDown,
  FadeInUp,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSession } from '../../auth/SessionContext';
import { LoginCockpitLoader } from '../../components/LoginCockpitLoader';
import { AuthBackdropGlow, AuthVisualTile, LivePulseDot } from '../../components/ui/AuthAtmosphere';
import { LivelyButton } from '../../components/ui/LivelyAuth';
import { useCaptainI18n } from '../../lib/language';
import { colors, fonts, radii } from '../../theme/tokens';

const p = colors.light;
const OTP_VISUAL = require('../../../assets/mascot/cap_mascot_shield_ok_light.jpg');
const OTP_SLOTS = [0, 1, 2, 3, 4, 5];

export default function CaptainOtpScreen() {
  const { phone, channel, otpRequestId, devOtp, mode, companyId } = useLocalSearchParams<{
    phone: string;
    channel?: 'sms' | 'whatsapp';
    otpRequestId?: string;
    devOtp?: string;
    mode?: 'login' | 'register';
    companyId?: string;
  }>();
  const { verifyOtp, requestOtp } = useSession();
  const { t } = useCaptainI18n();
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);

  const [otp, setOtp] = useState('');
  const [reqId, setReqId] = useState<string | undefined>(otpRequestId);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(30);
  const [pendingRoute, setPendingRoute] = useState<'/(auth)/profile-setup' | '/(tabs)/home' | null>(null);
  const [pilotName, setPilotName] = useState<string | undefined>(undefined);

  const handleLoaderDone = useCallback(() => {
    if (pendingRoute) router.replace(pendingRoute);
  }, [pendingRoute]);
  const reducedMotion = Boolean(useReducedMotion());
  const cursorOpacity = useSharedValue(1);

  useEffect(() => {
    if (reducedMotion) return;
    cursorOpacity.value = withRepeat(
      withSequence(
        withTiming(0, { duration: 480, easing: Easing.inOut(Easing.quad) }),
        withTiming(1, { duration: 480, easing: Easing.inOut(Easing.quad) }),
      ),
      -1,
      false,
    );
    return () => cancelAnimation(cursorOpacity);
  }, [reducedMotion, cursorOpacity]);

  const cursorStyle = useAnimatedStyle(() => ({
    opacity: cursorOpacity.value,
  }));

  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = setInterval(() => setResendIn((v) => Math.max(0, v - 1)), 1000);
    return () => clearInterval(timer);
  }, [resendIn]);

  const digits = otp.replace(/\D/g, '').slice(0, 6);
  const valid = /^[0-9]{4,6}$/.test(digits);

  const handleVerify = async () => {
    if (!valid || !phone || loading) return;
    setLoading(true);
    setError(null);
    try {
      const result = await verifyOtp({
        phone,
        otp: digits,
        otpRequestId: reqId,
        ...(companyId ? { companyId } : {}),
      });
      setPilotName((result.rider?.fullName || result.rider?.name || '').split(' ')[0] || undefined);
      if (mode === 'register' || result.isNewRider) {
        setPendingRoute('/(auth)/profile-setup');
      } else {
        setPendingRoute('/(tabs)/home');
      }
    } catch (err: any) {
      setError(err?.message || 'Invalid OTP. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    if (!phone || resendIn > 0) return;
    try {
      const res = await requestOtp(phone, channel === 'whatsapp' ? 'whatsapp' : 'sms', companyId);
      setReqId(res.requestId || res.otpRequestId);
      setResendIn(30);
      setError(null);
    } catch (err: any) {
      setError(err?.message || 'Could not resend OTP.');
    }
  };

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <SafeAreaView style={styles.safe} edges={['top']}>
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <ScrollView
            contentContainerStyle={[styles.scroll, styles.scrollPadBottom]}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            automaticallyAdjustKeyboardInsets
            showsVerticalScrollIndicator={false}
          >
            {/* Dark Editorial Header */}
            <Animated.View entering={FadeInDown.duration(300)} style={styles.stage}>
              <AuthBackdropGlow accent="#9FFDD3" />

              <View style={styles.topRow}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => router.back()}
                  style={styles.backBtn}
                >
                  <ArrowLeft color="#FFFFFF" size={19} strokeWidth={2.4} />
                </Pressable>
                <View style={styles.badgePill}>
                  <LivePulseDot color="#9FFDD3" />
                  <ShieldCheck color="#9FFDD3" size={12} strokeWidth={2.5} />
                  <Text style={styles.badgeText}>{(channel || 'sms').toUpperCase()}</Text>
                </View>
              </View>

              <View style={styles.stageRow}>
                <View style={styles.stageCopy}>
                  <Text style={styles.stageEyebrow}>VERIFICATION</Text>
                  <Text style={styles.stageTitle}>{t('verifyOtpTitle')}</Text>
                  <Text style={styles.stageSub}>
                    Sent to +91 {phone} via {(channel || 'sms').toUpperCase()}.
                  </Text>
                </View>
                <AuthVisualTile source={OTP_VISUAL} accent="#9FFDD3" size={62} />
              </View>
            </Animated.View>

            {/* Elevated Sheet with 6 Individual OTP Digit Boxes */}
            <Animated.View entering={FadeInUp.delay(50).duration(320)} style={styles.sheet}>
              {devOtp ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    setOtp(String(devOtp).replace(/\D/g, '').slice(0, 6));
                    setError(null);
                  }}
                  style={styles.devChip}
                >
                  <Sparkles color="#92400E" size={14} strokeWidth={2.4} />
                  <Text style={styles.devChipText}>DEV OTP: {devOtp} (tap to fill)</Text>
                </Pressable>
              ) : null}

              <Pressable
                onPress={() => inputRef.current?.focus()}
                style={styles.boxesRow}
                accessibilityLabel="Enter 6-digit OTP"
              >
                {OTP_SLOTS.map((slot) => {
                  const char = digits[slot] ?? '';
                  const isActive = slot === digits.length || (slot === 5 && digits.length === 6);
                  const filled = char.length > 0;
                  return (
                    <View
                      key={slot}
                      style={[
                        styles.digitBox,
                        filled && styles.digitBoxFilled,
                        isActive && styles.digitBoxActive,
                        Boolean(error) && styles.digitBoxError,
                      ]}
                    >
                      {filled ? (
                        <Text style={styles.digitText}>{char}</Text>
                      ) : isActive ? (
                        <Animated.View style={[styles.cursorBar, cursorStyle]} />
                      ) : null}
                    </View>
                  );
                })}
              </Pressable>

              {/* Real hidden input capturing keyboard, paste, and autofill */}
              <TextInput
                ref={inputRef}
                accessibilityLabel="One-time password"
                keyboardType="number-pad"
                textContentType="oneTimeCode"
                autoComplete="sms-otp"
                maxLength={6}
                value={digits}
                onChangeText={(val) => {
                  setOtp(val);
                  if (error) setError(null);
                }}
                autoFocus
                caretHidden
                style={styles.hiddenInput}
              />

              {error ? (
                <View style={styles.errorBox} accessibilityRole="alert">
                  <Text style={styles.errorText}>{error}</Text>
                </View>
              ) : null}

              <LivelyButton
                label={t('verifyAndSignIn')}
                loading={loading}
                disabled={!valid || loading}
                onPress={() => void handleVerify()}
              />

              <View style={styles.footerActions}>
                <Pressable
                  accessibilityRole="button"
                  disabled={resendIn > 0}
                  onPress={() => void handleResend()}
                  hitSlop={8}
                >
                  <Text style={[styles.resendText, resendIn > 0 && styles.disabledText]}>
                    {resendIn > 0 ? `${t('resendOtp')} in ${resendIn}s` : t('resendOtp')}
                  </Text>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  onPress={() => router.back()}
                  hitSlop={8}
                >
                  <Text style={styles.changeText}>{t('changePhoneNumber')}</Text>
                </Pressable>
              </View>
            </Animated.View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
      {pendingRoute ? (
        <LoginCockpitLoader pilotName={pilotName} onDone={handleLoaderDone} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#04140E' },
  safe: { flex: 1 },
  flex: { flex: 1 },
  scroll: { flexGrow: 1 },
  scrollPadBottom: { paddingBottom: 24 },
  stage: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 18,
    gap: 14,
    overflow: 'hidden',
  },
  stageRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  ambientWrap: { position: 'absolute', right: -30, top: -20 },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(159, 253, 211, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(159, 253, 211, 0.3)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.full,
  },
  badgeText: { fontFamily: fonts.bold, fontSize: 10.5, color: '#9FFDD3' },
  stageCopy: { flex: 1, gap: 3 },
  stageEyebrow: { fontFamily: fonts.bold, fontSize: 10.5, color: '#FBBF24', letterSpacing: 2.2 },
  stageTitle: { fontFamily: fonts.extrabold, fontSize: 28, lineHeight: 33, color: '#FFFFFF', letterSpacing: -0.7 },
  stageSub: { fontFamily: fonts.medium, fontSize: 13.5, lineHeight: 19, color: 'rgba(218, 245, 232, 0.72)' },
  sheet: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 26,
    gap: 14,
  },
  devChip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FCD34D',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radii.full,
  },
  devChipText: { fontFamily: fonts.bold, fontSize: 12, color: '#92400E' },
  boxesRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  digitBox: {
    flex: 1,
    height: 52,
    borderRadius: 13,
    borderWidth: 1.25,
    borderColor: '#E2E8E4',
    backgroundColor: '#F6F9F7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  digitBoxFilled: {
    borderColor: '#86EFAC',
    backgroundColor: '#ECFDF5',
  },
  digitBoxActive: {
    borderColor: '#005D42',
    borderWidth: 1.75,
    backgroundColor: '#FFFFFF',
  },
  digitBoxError: {
    borderColor: '#EF4444',
    backgroundColor: '#FEF2F2',
  },
  digitText: {
    fontFamily: fonts.extrabold,
    fontSize: 22,
    color: p.primary,
  },
  cursorBar: {
    width: 2,
    height: 22,
    borderRadius: 1,
    backgroundColor: p.primary,
  },
  hiddenInput: {
    position: 'absolute',
    opacity: 0.01,
    width: 1,
    height: 1,
  },
  errorBox: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 12,
    padding: 10,
  },
  errorText: { fontFamily: fonts.semibold, fontSize: 12.5, color: '#B91C1C' },
  footerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  resendText: { fontFamily: fonts.bold, fontSize: 13, color: p.primary },
  disabledText: { color: '#94A39B' },
  changeText: { fontFamily: fonts.semibold, fontSize: 13, color: p.onSurfaceVariant },
});
