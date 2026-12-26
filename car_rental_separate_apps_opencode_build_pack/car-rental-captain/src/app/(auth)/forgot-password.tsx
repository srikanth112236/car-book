import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ArrowLeft, CheckCircle2, KeyRound, Lock, Mail, Sparkles } from 'lucide-react-native';
import { useState } from 'react';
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
import { api, DEFAULT_COMPANY_ID } from '../../api/client';
import { AuthErrorModal } from '../../components/ui/AuthErrorModal';
import { AuthHeroBackdrop } from '../../components/ui/AuthHeroBackdrop';
import { LivelyButton, LivelyInput, PasswordStrengthBar } from '../../components/ui/LivelyAuth';
import { useCaptainI18n } from '../../lib/language';
import { fonts, radii } from '../../theme/tokens';

const INK = '#0B1712';
const INK_MUTED = '#4F5E57';
const ACCENT = '#005D42';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function CaptainForgotPasswordScreen() {
  const { t } = useCaptainI18n();
  const params = useLocalSearchParams<{ email?: string }>();
  const [step, setStep] = useState<'request' | 'reset' | 'done'>('request');
  const [email, setEmail] = useState(typeof params.email === 'string' ? params.email : '');
  const [token, setToken] = useState('');
  const [devAutoFilled, setDevAutoFilled] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const cleanEmail = email.trim().toLowerCase();
  const emailValid = EMAIL_RE.test(cleanEmail);
  const passwordValid = newPassword.length >= 8;
  const passwordsMatch = newPassword === confirmPassword && confirmPassword.length > 0;
  const canReset = token.trim().length >= 16 && passwordValid && passwordsMatch && !busy;

  const handleRequest = async () => {
    if (!emailValid || busy) return;
    setBusy(true);
    setError('');
    setInfo('');
    setDevAutoFilled(false);
    try {
      const res = await api<{ message?: string }>('/rider/auth/forgot-password', {
        method: 'POST',
        skipAuthRefresh: true,
        body: { email: cleanEmail, companyId: DEFAULT_COMPANY_ID },
      });
      let filled = false;
      try {
        const dev = await api<{ token?: string }>(
          `/rider/auth/dev/reset-token?email=${encodeURIComponent(cleanEmail)}`,
          { skipAuthRefresh: true },
        );
        if (dev?.token) {
          setToken(dev.token);
          setDevAutoFilled(true);
          filled = true;
        }
      } catch {
        // Production: user pastes token from email.
      }
      setInfo(
        filled
          ? 'Reset token auto-filled for dev testing.'
          : res?.message || 'If an account exists for this email, a reset token has been sent.',
      );
      setStep('reset');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    if (!canReset) return;
    setBusy(true);
    setError('');
    try {
      await api('/rider/auth/reset-password', {
        method: 'POST',
        skipAuthRefresh: true,
        body: { token: token.trim(), newPassword },
      });
      setStep('done');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reset failed');
    } finally {
      setBusy(false);
    }
  };

  const stepIndex = step === 'request' ? 0 : step === 'reset' ? 1 : 2;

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
            {/* Top Navigation + Title over Hero Image */}
            <Animated.View entering={FadeInDown.duration(260)} style={styles.topArea}>
              <View style={styles.topRow}>
                <Pressable
                  accessibilityRole="button"
                  hitSlop={8}
                  onPress={() => {
                    if (step === 'reset') {
                      setStep('request');
                      setError('');
                      return;
                    }
                    if (router.canGoBack()) router.back();
                    else router.replace('/(auth)/login');
                  }}
                  style={styles.backBtn}
                >
                  <ArrowLeft color="#FFFFFF" size={18} strokeWidth={2.4} />
                </Pressable>
                <Text style={styles.stepPill}>
                  {step === 'request' ? 'STEP 1 / 2' : step === 'reset' ? 'STEP 2 / 2' : 'DONE'}
                </Text>
              </View>

              <View style={styles.heroCopy}>
                <Text style={styles.heroTitle}>{t('resetPartnerPassword')}</Text>
                <Text style={styles.heroSub}>
                  {step === 'request'
                    ? 'Enter your email for a 15-min reset token.'
                    : step === 'reset'
                      ? 'Paste token and choose a new password.'
                      : 'Password updated securely.'}
                </Text>
                <View style={styles.progressRow}>
                  {[0, 1, 2].map((i) => (
                    <View
                      key={i}
                      style={[styles.progressBar, i <= stepIndex && styles.progressBarActive]}
                    />
                  ))}
                </View>
              </View>
            </Animated.View>

            {/* Full-Width Premium Bottom Sheet */}
            <Animated.View entering={FadeInUp.delay(40).duration(280)} style={styles.card}>
              <View style={styles.sheetHandle} />
              {step === 'request' ? (
                <View style={styles.formBody}>
                  <View style={styles.headRow}>
                    <View style={styles.iconBadge}>
                      <KeyRound color={ACCENT} size={18} strokeWidth={2.2} />
                    </View>
                    <View style={styles.headCopy}>
                      <Text style={styles.cardTitle}>Recover Account</Text>
                      <Text style={styles.cardSub}>We&apos;ll send a token to your email.</Text>
                    </View>
                  </View>

                  <View style={styles.fieldGroup}>
                    <Text style={styles.label}>Registered Email</Text>
                    <LivelyInput
                      icon={<Mail color={INK_MUTED} size={16} strokeWidth={2} />}
                      placeholder="vikram@example.com"
                      autoCapitalize="none"
                      keyboardType="email-address"
                      valid={emailValid}
                      value={email}
                      onChangeText={(val) => {
                        setEmail(val);
                        if (error) setError('');
                      }}
                    />
                  </View>

                  {error ? (
                    <View style={styles.errorBox} accessibilityRole="alert">
                      <Text style={styles.errorText}>{error}</Text>
                    </View>
                  ) : null}

                  <LivelyButton
                    label="Send Reset Token"
                    loading={busy}
                    disabled={!emailValid || busy}
                    onPress={() => void handleRequest()}
                  />

                  <Pressable
                    accessibilityRole="button"
                    hitSlop={8}
                    onPress={() => router.replace('/(auth)/login')}
                    style={styles.backLinkWrap}
                  >
                    <Text style={styles.backLink}>Back to Sign in</Text>
                  </Pressable>
                </View>
              ) : null}

              {step === 'reset' ? (
                <View style={styles.formBody}>
                  {info ? (
                    <View style={styles.infoBox}>
                      {devAutoFilled ? <Sparkles color={ACCENT} size={14} strokeWidth={2.2} /> : null}
                      <Text style={styles.infoText}>{info}</Text>
                    </View>
                  ) : null}

                  <View style={styles.fieldGroup}>
                    <Text style={styles.label}>Reset Token</Text>
                    <LivelyInput
                      icon={<KeyRound color={INK_MUTED} size={16} strokeWidth={2} />}
                      placeholder="Paste reset token"
                      autoCapitalize="none"
                      valid={token.trim().length >= 16}
                      value={token}
                      onChangeText={setToken}
                    />
                  </View>

                  <View style={styles.fieldGroup}>
                    <Text style={styles.label}>New Password</Text>
                    <LivelyInput
                      icon={<Lock color={INK_MUTED} size={16} strokeWidth={2} />}
                      placeholder="Minimum 8 characters"
                      isPassword
                      autoCapitalize="none"
                      value={newPassword}
                      onChangeText={setNewPassword}
                    />
                    <PasswordStrengthBar password={newPassword} />
                  </View>

                  <View style={styles.fieldGroup}>
                    <Text style={styles.label}>Confirm Password</Text>
                    <LivelyInput
                      icon={<Lock color={INK_MUTED} size={16} strokeWidth={2} />}
                      placeholder="Re-enter password"
                      isPassword
                      autoCapitalize="none"
                      valid={passwordsMatch}
                      errorText={
                        confirmPassword.length > 0 && !passwordsMatch
                          ? 'Passwords do not match.'
                          : undefined
                      }
                      value={confirmPassword}
                      onChangeText={setConfirmPassword}
                    />
                  </View>

                  {error ? (
                    <View style={styles.errorBox} accessibilityRole="alert">
                      <Text style={styles.errorText}>{error}</Text>
                    </View>
                  ) : null}

                  <LivelyButton
                    label="Update Password"
                    loading={busy}
                    disabled={!canReset}
                    onPress={() => void handleReset()}
                  />
                </View>
              ) : null}

              {step === 'done' ? (
                <View style={styles.doneBody}>
                  <View style={styles.doneIcon}>
                    <CheckCircle2 color={ACCENT} size={30} strokeWidth={2.2} />
                  </View>
                  <Text style={styles.doneTitle}>Password updated</Text>
                  <Text style={styles.doneText}>
                    Sign in now with your new Kwiqdo Pilot password.
                  </Text>
                  <View style={styles.doneBtnWrap}>
                    <LivelyButton
                      label="Back to Sign in"
                      onPress={() => router.replace('/(auth)/login')}
                    />
                  </View>
                </View>
              ) : null}
            </Animated.View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>

      <AuthErrorModal
        error={error}
        context="forgot"
        emailHint={cleanEmail}
        onClose={() => setError('')}
      />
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
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(4,20,14,0.52)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepPill: {
    fontFamily: fonts.extrabold,
    fontSize: 10.5,
    color: '#9FFDD3',
    letterSpacing: 1.2,
    backgroundColor: 'rgba(4,20,14,0.52)',
    borderWidth: 1,
    borderColor: 'rgba(159,253,211,0.32)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.full,
  },
  heroCopy: { gap: 4 },
  heroTitle: {
    fontFamily: fonts.extrabold,
    fontSize: 24,
    lineHeight: 29,
    color: '#FFFFFF',
    letterSpacing: -0.5,
  },
  heroSub: {
    fontFamily: fonts.medium,
    fontSize: 12.5,
    color: 'rgba(255,255,255,0.82)',
  },
  progressRow: { flexDirection: 'row', gap: 6, marginTop: 6, maxWidth: 160 },
  progressBar: { flex: 1, height: 3, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.26)' },
  progressBarActive: { backgroundColor: '#9FFDD3' },
  card: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    borderTopWidth: 1,
    borderColor: '#E6ECE8',
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: Platform.OS === 'ios' ? 30 : 20,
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
    marginBottom: 12,
  },
  formBody: { gap: 10 },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 2 },
  iconBadge: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#EBF5F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headCopy: { flex: 1, gap: 1 },
  cardTitle: { fontFamily: fonts.extrabold, color: INK, fontSize: 17, letterSpacing: -0.3 },
  cardSub: { fontFamily: fonts.medium, color: INK_MUTED, fontSize: 12 },
  fieldGroup: { gap: 4 },
  label: { fontFamily: fonts.bold, color: INK, fontSize: 12 },
  infoBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#EBF5F0',
    borderWidth: 1,
    borderColor: '#BFE0CE',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  infoText: { flex: 1, fontFamily: fonts.semibold, color: '#065F46', fontSize: 12 },
  errorBox: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: radii.md,
    padding: 10,
  },
  errorText: { fontFamily: fonts.semibold, color: '#B91C1C', fontSize: 12 },
  backLinkWrap: { alignSelf: 'center', paddingVertical: 4 },
  backLink: { fontFamily: fonts.bold, color: ACCENT, fontSize: 12.5 },
  doneBody: { alignItems: 'center', gap: 10, paddingVertical: 14 },
  doneIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#EBF5F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  doneTitle: { fontFamily: fonts.extrabold, fontSize: 20, color: INK },
  doneText: {
    fontFamily: fonts.medium,
    fontSize: 13,
    color: INK_MUTED,
    textAlign: 'center',
    lineHeight: 18,
    maxWidth: 240,
  },
  doneBtnWrap: { width: '100%', marginTop: 4 },
});
