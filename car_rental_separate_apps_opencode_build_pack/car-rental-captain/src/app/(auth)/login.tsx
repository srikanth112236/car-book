import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Lock, Mail, Smartphone } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, { FadeInDown, FadeInUp } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Path, Rect } from 'react-native-svg';
import { DEFAULT_COMPANY_ID } from '../../api/client';
import { useSession } from '../../auth/SessionContext';
import { AuthErrorModal } from '../../components/ui/AuthErrorModal';
import { AuthHeroBackdrop } from '../../components/ui/AuthHeroBackdrop';
import { LoginCockpitLoader } from '../../components/LoginCockpitLoader';
import { LivelyButton, LivelyInput } from '../../components/ui/LivelyAuth';
import { useCaptainI18n } from '../../lib/language';
import { fonts, radii } from '../../theme/tokens';

const INK = '#0B1712';
const INK_MUTED = '#4F5E57';
const ACCENT = '#005D42';

export default function CaptainLoginScreen() {
  const { t } = useCaptainI18n();
  const { signInWithPassword } = useSession();
  const [emailOrPhone, setEmailOrPhone] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pendingRoute, setPendingRoute] = useState<'/(auth)/profile-setup' | '/kyc' | '/(tabs)/home' | null>(null);
  const [pilotName, setPilotName] = useState<string | undefined>(undefined);

  const handleLoaderDone = useCallback(() => {
    if (pendingRoute) router.replace(pendingRoute);
  }, [pendingRoute]);

  const trimmed = emailOrPhone.trim();
  const idValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed) || /^[6-9][0-9]{9}$/.test(trimmed);
  const canSubmit = trimmed.length >= 3 && password.length > 0 && !busy;
  const needsRegister =
    error.toLowerCase().includes('not found') || error.toLowerCase().includes('register first');

  const submit = async () => {
    if (!canSubmit) return;
    setBusy(true);
    setError('');
    try {
      const { rider } = await signInWithPassword({
        emailOrPhone: trimmed,
        password,
        companyId: DEFAULT_COMPANY_ID,
      });
      const needsProfile = !(rider?.fullName || rider?.name);
      const isKycDone = rider?.kycStatus === 'approved' || rider?.onboardingStatus === 'active';
      setPilotName((rider?.fullName || rider?.name || '').split(' ')[0] || undefined);
      if (needsProfile) {
        setPendingRoute('/(auth)/profile-setup');
      } else if (!isKycDone) {
        setPendingRoute('/kyc');
      } else {
        setPendingRoute('/(tabs)/home');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <AuthHeroBackdrop />

      <SafeAreaView style={styles.safe} edges={['top']}>
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <ScrollView
            contentContainerStyle={styles.scroll}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            showsVerticalScrollIndicator={false}
          >
            {/* Top Brand Bar over Hero Image */}
            <Animated.View entering={FadeInDown.duration(260)} style={styles.topArea}>
              <View style={styles.brandRow}>
                <View style={styles.brandMark}>
                  <Svg width="15" height="15" viewBox="0 0 40 40" fill="none">
                    <Path
                      d="M11 7H17.5V18.2L27.8 7H35L23.2 19.6L35.4 33H27.8L17.5 21.3V33H11V7Z"
                      fill="#04140E"
                    />
                    <Rect x="4.5" y="17.5" width="4.5" height="5" rx="1.5" fill="#04140E" />
                  </Svg>
                </View>
                <Text style={styles.brandLabel}>KWIQDO PILOT</Text>
              </View>

              <View style={styles.heroCopy}>
                <Text style={styles.heroTitle}>{t('partnerSignIn')}</Text>
                <Text style={styles.heroSub}>Live rides, instant payouts, full control.</Text>
              </View>
            </Animated.View>

            {/* Full-Width Premium Bottom Sheet */}
            <Animated.View entering={FadeInUp.delay(40).duration(280)} style={styles.card}>
              <View style={styles.sheetHandle} />
              <View style={styles.segmentWrap}>
                <View style={[styles.segmentBtn, styles.segmentBtnActive]}>
                  <Text style={[styles.segmentText, styles.segmentTextActive]}>Sign In</Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  hitSlop={4}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    router.replace('/(auth)/register');
                  }}
                  style={styles.segmentBtn}
                >
                  <Text style={styles.segmentText}>Register</Text>
                </Pressable>
              </View>

              <View style={styles.fieldGroup}>
                <Text style={styles.label}>Mobile or Email</Text>
                <LivelyInput
                  icon={<Mail color={INK_MUTED} size={16} strokeWidth={2} />}
                  placeholder="9876543210 or pilot@example.com"
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="email-address"
                  valid={idValid}
                  value={emailOrPhone}
                  onChangeText={(val) => {
                    setEmailOrPhone(val);
                    if (error) setError('');
                  }}
                />
              </View>

              <View style={styles.fieldGroup}>
                <View style={styles.labelRow}>
                  <Text style={styles.label}>Password</Text>
                  <Pressable
                    accessibilityRole="button"
                    hitSlop={8}
                    onPress={() =>
                      router.push({
                        pathname: '/(auth)/forgot-password',
                        params: emailOrPhone.includes('@') ? { email: trimmed } : undefined,
                      })
                    }
                  >
                    <Text style={styles.forgotLink}>Forgot?</Text>
                  </Pressable>
                </View>
                <LivelyInput
                  icon={<Lock color={INK_MUTED} size={16} strokeWidth={2} />}
                  placeholder="Enter password"
                  isPassword
                  autoCapitalize="none"
                  value={password}
                  onChangeText={(val) => {
                    setPassword(val);
                    if (error) setError('');
                  }}
                  returnKeyType="done"
                  onSubmitEditing={() => {
                    if (canSubmit) void submit();
                  }}
                />
              </View>

              {error ? (
                <View style={styles.errorBox} accessibilityRole="alert">
                  <Text style={styles.errorText}>{error}</Text>
                  {needsRegister ? (
                    <Pressable
                      onPress={() => router.replace('/(auth)/register')}
                      style={styles.registerHintBtn}
                    >
                      <Text style={styles.registerHintText}>Create Pilot account →</Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}

              <LivelyButton
                label="Sign in"
                loading={busy}
                disabled={!canSubmit}
                onPress={() => void submit()}
              />

              <View style={styles.dividerRow}>
                <View style={styles.dividerLine} />
                <Text style={styles.dividerLabel}>or</Text>
                <View style={styles.dividerLine} />
              </View>

              <Pressable
                accessibilityRole="button"
                hitSlop={4}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  router.push('/(auth)/phone');
                }}
                style={({ pressed }) => [styles.otpBtn, pressed && styles.pressed]}
              >
                <Smartphone color={ACCENT} size={16} strokeWidth={2.3} />
                <Text style={styles.otpTitle}>Continue with Phone OTP</Text>
              </Pressable>

              <Text style={styles.legalFoot}>
                By continuing you agree to Partner Terms &amp; Privacy Policy.
              </Text>
            </Animated.View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>

      <AuthErrorModal
        error={error}
        context="login"
        emailHint={trimmed}
        onClose={() => setError('')}
      />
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
  scroll: {
    flexGrow: 1,
    justifyContent: 'space-between',
    paddingTop: 10,
  },
  topArea: {
    flex: 1,
    justifyContent: 'space-between',
    minHeight: 210,
    paddingHorizontal: 20,
    paddingBottom: 16,
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  brandMark: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: '#9FFDD3',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandLabel: {
    fontFamily: fonts.extrabold,
    fontSize: 12,
    color: '#FFFFFF',
    letterSpacing: 1.5,
  },
  heroCopy: { gap: 2 },
  heroTitle: {
    fontFamily: fonts.extrabold,
    fontSize: 25,
    lineHeight: 30,
    color: '#FFFFFF',
    letterSpacing: -0.5,
  },
  heroSub: {
    fontFamily: fonts.medium,
    fontSize: 12.5,
    color: 'rgba(255,255,255,0.82)',
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    borderTopWidth: 1,
    borderColor: '#E6ECE8',
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: Platform.OS === 'ios' ? 30 : 20,
    gap: 10,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: -6 },
    shadowOpacity: 0.16,
    shadowRadius: 16,
    elevation: 14,
  },
  sheetHandle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#D6DFDA',
    marginBottom: 4,
  },
  segmentWrap: {
    flexDirection: 'row',
    backgroundColor: '#F2F5F3',
    borderRadius: 10,
    padding: 3,
    borderWidth: 1,
    borderColor: '#DDE5E0',
  },
  segmentBtn: {
    flex: 1,
    height: 36,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentBtnActive: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DDE5E0',
  },
  segmentText: { fontFamily: fonts.bold, color: INK_MUTED, fontSize: 13 },
  segmentTextActive: { color: ACCENT },
  fieldGroup: { gap: 4 },
  labelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { fontFamily: fonts.bold, color: INK, fontSize: 12 },
  forgotLink: { fontFamily: fonts.bold, color: ACCENT, fontSize: 12 },
  errorBox: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: radii.md,
    padding: 10,
    gap: 6,
  },
  errorText: { fontFamily: fonts.semibold, color: '#B91C1C', fontSize: 12 },
  registerHintBtn: {
    alignSelf: 'flex-start',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#FCA5A5',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  registerHintText: { fontFamily: fonts.bold, color: '#991B1B', fontSize: 11.5 },
  dividerRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  dividerLine: { flex: 1, height: 1, backgroundColor: '#E5EAE6' },
  dividerLabel: { fontFamily: fonts.semibold, color: INK_MUTED, fontSize: 11 },
  otpBtn: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#EBF5F0',
    borderWidth: 1.25,
    borderColor: '#BFE0CE',
    borderRadius: 11,
  },
  otpTitle: { fontFamily: fonts.extrabold, fontSize: 13.5, color: ACCENT },
  legalFoot: {
    fontFamily: fonts.medium,
    fontSize: 11,
    color: INK_MUTED,
    textAlign: 'center',
  },
  pressed: { opacity: 0.84, transform: [{ scale: 0.99 }] },
});
