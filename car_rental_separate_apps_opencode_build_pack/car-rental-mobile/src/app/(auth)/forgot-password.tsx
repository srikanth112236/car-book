import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { CheckCircle2, KeyRound, Lock, Mail, Sparkles } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInUp } from 'react-native-reanimated';
import { api } from '../../api/client';
import { AuthErrorModal } from '../../components/ui/AuthErrorModal';
import { AuthFullScreenShell } from '../../components/ui/AuthFullScreenShell';
import { LivelyButton, LivelyInput, PasswordStrengthBar } from '../../components/ui/LivelyAuth';
import { colors, fonts, radii, semantic, spacing } from '../../theme/tokens';
import { useI18n } from '../../lib/i18n';

const p = colors.light;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Step = 'request' | 'reset' | 'done';

export default function ForgotPasswordScreen() {
  const { t } = useI18n();
  const params = useLocalSearchParams<{ email?: string }>();
  const [step, setStep] = useState<Step>('request');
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

  const handleRequestReset = async () => {
    if (!emailValid || busy) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    setBusy(true);
    setError('');
    setInfo('');
    setDevAutoFilled(false);
    try {
      const res = await api<{ success?: boolean; message?: string }>('/auth/forgot-password', {
        method: 'POST',
        skipAuthRefresh: true,
        body: { email: cleanEmail },
      });

      let filled = false;
      try {
        const dev = await api<{ token?: string }>(
          `/auth/dev/reset-token?email=${encodeURIComponent(cleanEmail)}`,
          { skipAuthRefresh: true },
        );
        if (dev?.token) {
          setToken(dev.token);
          setDevAutoFilled(true);
          filled = true;
        }
      } catch {
        // Production: user pastes reset token from email.
      }

      setInfo(
        filled
          ? 'Reset token generated and auto-filled for dev testing.'
          : res?.message || 'If an account exists for this email, a reset link has been sent.',
      );
      setStep('reset');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not request password reset');
    } finally {
      setBusy(false);
    }
  };

  const handleResetPassword = async () => {
    if (!canReset) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    setBusy(true);
    setError('');
    try {
      await api('/auth/reset-password', {
        method: 'POST',
        skipAuthRefresh: true,
        body: { token: token.trim(), newPassword },
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      setStep('done');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reset failed. Check your token and try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <AuthFullScreenShell
        eyebrow={
          step === 'request'
            ? 'Step 1 of 2 · Verify email'
            : step === 'reset'
              ? 'Step 2 of 2 · New password'
              : 'All set'
        }
        headline={step === 'done' ? t('passwordUpdated') : t('resetPassword')}
        statusText={
          step === 'done'
            ? 'Previous sessions signed out securely'
            : '15-minute single-use recovery token'
        }
        compactHero
        onBack={() => {
          if (step === 'reset') {
            setStep('request');
            setError('');
            return;
          }
          if (router.canGoBack()) router.back();
          else router.replace('/login');
        }}
      >
        {/* Sleek Stepper */}
        <View style={styles.stepperRow}>
          <View style={[styles.stepPill, styles.stepPillActive]}>
            <Text style={styles.stepPillTextActive}>1. Request</Text>
          </View>
          <View
            style={[
              styles.stepConnector,
              (step === 'reset' || step === 'done') && styles.stepConnectorActive,
            ]}
          />
          <View
            style={[
              styles.stepPill,
              (step === 'reset' || step === 'done') && styles.stepPillActive,
            ]}
          >
            <Text
              style={[
                styles.stepPillText,
                (step === 'reset' || step === 'done') && styles.stepPillTextActive,
              ]}
            >
              2. New Password
            </Text>
          </View>
        </View>

        {step === 'request' ? (
          <Animated.View entering={FadeInUp.duration(260)} style={styles.section}>
            <View style={styles.iconBadge}>
              <KeyRound color={p.primary} size={22} strokeWidth={2.2} />
            </View>
            <Text style={styles.bodyText}>
              Enter the email linked to your Kwiqdo account and we will issue a 15-minute reset
              token.
            </Text>

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>Account Email</Text>
              <LivelyInput
                icon={<Mail color={p.onSurfaceVariant} size={18} strokeWidth={2} />}
                placeholder="name@example.com"
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                valid={emailValid}
                value={email}
                onChangeText={(val) => {
                  setEmail(val);
                  if (error) setError('');
                }}
                returnKeyType="done"
                onSubmitEditing={() => {
                  if (emailValid) void handleRequestReset();
                }}
              />
            </View>

            {error ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : null}

            <LivelyButton
              label="Send Reset Link"
              loading={busy}
              disabled={!emailValid}
              onPress={() => void handleRequestReset()}
            />
          </Animated.View>
        ) : null}

        {step === 'reset' ? (
          <Animated.View entering={FadeInUp.duration(260)} style={styles.section}>
            <Text style={styles.bodyText}>
              Enter your reset token for <Text style={styles.boldText}>{cleanEmail}</Text> and
              choose a strong new password.
            </Text>

            {info ? (
              <View style={styles.infoBox}>
                {devAutoFilled ? (
                  <Sparkles color={p.primaryContainer} size={15} strokeWidth={2.2} />
                ) : null}
                <Text style={styles.infoText}>{info}</Text>
              </View>
            ) : null}

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>Reset Token</Text>
              <LivelyInput
                icon={<KeyRound color={p.onSurfaceVariant} size={18} strokeWidth={2} />}
                placeholder="Paste reset token"
                autoCapitalize="none"
                autoCorrect={false}
                valid={token.trim().length >= 16}
                value={token}
                onChangeText={(val) => {
                  setToken(val);
                  if (error) setError('');
                }}
              />
            </View>

            <View style={styles.fieldGroup}>
              <View style={styles.labelRow}>
                <Text style={styles.label}>New Password</Text>
                <Text style={[styles.hintTag, passwordValid && styles.hintTagOk]}>
                  {passwordValid ? '8+ chars OK' : `${newPassword.length}/8 min`}
                </Text>
              </View>
              <LivelyInput
                icon={<Lock color={p.onSurfaceVariant} size={18} strokeWidth={2} />}
                placeholder="At least 8 characters"
                isPassword
                autoCapitalize="none"
                value={newPassword}
                onChangeText={setNewPassword}
              />
              <PasswordStrengthBar password={newPassword} />
            </View>

            <View style={styles.fieldGroup}>
              <View style={styles.labelRow}>
                <Text style={styles.label}>Confirm Password</Text>
                {confirmPassword.length > 0 ? (
                  <Text style={[styles.hintTag, passwordsMatch && styles.hintTagOk]}>
                    {passwordsMatch ? 'Matches' : 'Does not match'}
                  </Text>
                ) : null}
              </View>
              <LivelyInput
                icon={<Lock color={p.onSurfaceVariant} size={18} strokeWidth={2} />}
                placeholder="Re-enter new password"
                isPassword
                autoCapitalize="none"
                value={confirmPassword}
                onChangeText={setConfirmPassword}
              />
            </View>

            {error ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : null}

            <LivelyButton
              label="Update Password"
              loading={busy}
              disabled={!canReset}
              onPress={() => void handleResetPassword()}
            />
          </Animated.View>
        ) : null}

        {step === 'done' ? (
          <Animated.View entering={FadeInUp.duration(260)} style={styles.doneSection}>
            <View style={styles.doneIcon}>
              <CheckCircle2 color={p.primaryContainer} size={34} strokeWidth={2.2} />
            </View>
            <Text style={styles.doneTitle}>You are all set</Text>
            <Text style={styles.doneBody}>
              Your password has been updated and previous sessions were signed out. Sign in with
              your new password to continue.
            </Text>
            <LivelyButton label="Back to Sign in" onPress={() => router.replace('/login')} />
          </Animated.View>
        ) : null}
      </AuthFullScreenShell>

      <AuthErrorModal
        error={error}
        context="forgot"
        emailHint={cleanEmail}
        onClose={() => setError('')}
      />
    </>
  );
}

const styles = StyleSheet.create({
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 4,
  },
  stepPill: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: radii.full,
    backgroundColor: p.surfaceContainerLow,
    borderWidth: 1,
    borderColor: p.surfaceContainerHigh,
  },
  stepPillActive: {
    backgroundColor: p.primary,
    borderColor: p.primary,
  },
  stepPillText: { fontFamily: fonts.bold, color: p.onSurfaceVariant, fontSize: 12 },
  stepPillTextActive: { fontFamily: fonts.bold, color: p.onPrimary, fontSize: 12 },
  stepConnector: {
    width: 28,
    height: 2,
    borderRadius: 2,
    backgroundColor: p.outlineVariant,
  },
  stepConnectorActive: { backgroundColor: p.primary },
  section: { gap: spacing.md },
  iconBadge: {
    width: 48,
    height: 48,
    borderRadius: 15,
    backgroundColor: semantic.brand.bg,
    borderWidth: 1,
    borderColor: semantic.brand.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bodyText: {
    fontFamily: fonts.medium,
    color: p.onSurfaceVariant,
    fontSize: 13.5,
    lineHeight: 20,
  },
  boldText: { fontFamily: fonts.bold, color: p.onSurface },
  fieldGroup: { gap: 6 },
  labelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { fontFamily: fonts.bold, color: p.onSurface, fontSize: 13 },
  hintTag: { fontFamily: fonts.bold, color: p.onSurfaceVariant, fontSize: 11.5 },
  hintTagOk: { color: p.primaryContainer },
  errorBox: {
    backgroundColor: semantic.danger.bg,
    borderWidth: 1,
    borderColor: semantic.danger.border,
    borderRadius: radii.md,
    padding: 11,
  },
  errorText: { fontFamily: fonts.semibold, color: semantic.danger.fg, fontSize: 12.5 },
  infoBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: semantic.success.bg,
    borderWidth: 1,
    borderColor: semantic.success.border,
    borderRadius: radii.md,
    padding: 11,
  },
  infoText: { flex: 1, fontFamily: fonts.semibold, color: semantic.success.fg, fontSize: 12.5 },
  doneSection: {
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
  },
  doneIcon: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: semantic.success.bg,
    borderWidth: 1,
    borderColor: semantic.success.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  doneTitle: { fontFamily: fonts.extrabold, color: p.onSurface, fontSize: 21 },
  doneBody: {
    fontFamily: fonts.medium,
    color: p.onSurfaceVariant,
    fontSize: 13.5,
    lineHeight: 20,
    textAlign: 'center',
  },
});
