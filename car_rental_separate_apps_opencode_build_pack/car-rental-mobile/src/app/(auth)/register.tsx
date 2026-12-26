import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { CheckCircle2, Lock, Mail, User } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { useSession } from '../../auth/SessionContext';
import { AuthErrorModal } from '../../components/ui/AuthErrorModal';
import { AuthFullScreenShell } from '../../components/ui/AuthFullScreenShell';
import { LivelyButton, LivelyInput, PasswordStrengthBar } from '../../components/ui/LivelyAuth';
import { useI18n } from '../../lib/i18n';
import { colors, elevation, fonts, radii, semantic, spacing } from '../../theme/tokens';

const p = colors.light;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const INDIAN_MOBILE_RE = /^[6-9][0-9]{9}$/;

export default function CustomerRegisterScreen() {
  const { phone: initialPhone } = useLocalSearchParams<{ phone?: string }>();
  const { register } = useSession();
  const { t } = useI18n();
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState(initialPhone ?? '');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [termsAccepted, setTermsAccepted] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const phoneDigits = phone.replace(/\D/g, '').slice(0, 10);
  const trimmedEmail = email.trim().toLowerCase();
  const emailValid = trimmedEmail.length === 0 || EMAIL_RE.test(trimmedEmail);
  const phoneValid = INDIAN_MOBILE_RE.test(phoneDigits);
  const nameValid = fullName.trim().length >= 2;
  const passwordValid = password.length >= 8;
  const valid = nameValid && phoneValid && emailValid && passwordValid && termsAccepted;

  const submit = async () => {
    if (!valid || loading) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    setLoading(true);
    setError(null);
    setSuccess(null);
    const effectiveEmail = trimmedEmail || `rider_${phoneDigits}@mobile.wheelhouse.local`;
    try {
      const result = await register({
        fullName: fullName.trim(),
        email: effectiveEmail,
        phone: phoneDigits,
        password,
        termsAccepted: true,
      });
      setSuccess(result.message);
      if (result.autoVerified) {
        router.replace('/(tabs)/home');
      } else {
        setTimeout(() => router.replace('/login'), 1200);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Registration failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <AuthFullScreenShell
        eyebrow={t('quickSignupEyebrow')}
        headline={t('createAccountTitle')}
        badgeText="Instant Pass & GST"
        statusText="DPDP compliant · Zero spam"
        compactHero
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/login'))}
      >
        <View style={styles.segmentWrap}>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              router.replace('/login');
            }}
            style={({ pressed }) => [styles.segmentBtn, pressed && styles.pressed]}
          >
            <Text style={styles.segmentText}>{t('signIn')}</Text>
          </Pressable>
          <View style={[styles.segmentBtn, styles.segmentBtnActive]}>
            <Text style={[styles.segmentText, styles.segmentTextActive]}>{t('createAccount')}</Text>
          </View>
        </View>

        <View style={styles.progressStrip}>
          <View style={[styles.progressChip, nameValid && styles.progressChipDone]}>
            <View style={[styles.progressDot, nameValid && styles.progressDotDone]} />
            <Text style={[styles.progressLabel, nameValid && styles.progressLabelDone]}>
              Profile
            </Text>
          </View>
          <View style={[styles.progressChip, phoneValid && styles.progressChipDone]}>
            <View style={[styles.progressDot, phoneValid && styles.progressDotDone]} />
            <Text style={[styles.progressLabel, phoneValid && styles.progressLabelDone]}>
              Mobile
            </Text>
          </View>
          <View style={[styles.progressChip, passwordValid && styles.progressChipDone]}>
            <View style={[styles.progressDot, passwordValid && styles.progressDotDone]} />
            <Text style={[styles.progressLabel, passwordValid && styles.progressLabelDone]}>
              Security
            </Text>
          </View>
        </View>

        <View style={styles.formStack}>
          <View style={styles.fieldGroup}>
            <Text style={styles.label}>{t('fullNameLabel')}</Text>
            <LivelyInput
              icon={<User color={p.onSurfaceVariant} size={18} strokeWidth={2} />}
              placeholder="Asha Reddy"
              autoCapitalize="words"
              valid={nameValid}
              value={fullName}
              onChangeText={setFullName}
            />
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>{t('mobileNumberLabel')}</Text>
            <LivelyInput
              prefix="+91"
              placeholder="9876543210"
              keyboardType="phone-pad"
              maxLength={10}
              valid={phoneValid}
              value={phoneDigits}
              onChangeText={setPhone}
            />
          </View>

          <View style={styles.fieldGroup}>
            <View style={styles.labelRow}>
              <Text style={styles.label}>{t('emailOptionalLabel')}</Text>
              <Text style={styles.hintTag}>GST receipts & recovery</Text>
            </View>
            <LivelyInput
              icon={<Mail color={p.onSurfaceVariant} size={18} strokeWidth={2} />}
              placeholder="asha@example.com"
              autoCapitalize="none"
              keyboardType="email-address"
              valid={trimmedEmail.length > 0 && emailValid}
              errorText={!emailValid ? 'Enter a valid email address.' : undefined}
              value={email}
              onChangeText={setEmail}
            />
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>{t('passwordLabel')}</Text>
            <LivelyInput
              icon={<Lock color={p.onSurfaceVariant} size={18} strokeWidth={2} />}
              placeholder="At least 8 characters"
              isPassword
              autoCapitalize="none"
              value={password}
              onChangeText={setPassword}
            />
            <PasswordStrengthBar password={password} />
          </View>
        </View>

        <View style={styles.termsCard}>
          <Switch
            value={termsAccepted}
            onValueChange={setTermsAccepted}
            trackColor={{ false: p.outlineVariant, true: p.primary }}
            thumbColor={p.surfaceContainerLowest}
          />
          <Text style={styles.termsText}>
            {t('termsConsentText')}
          </Text>
        </View>

        {error ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : null}

        {success ? (
          <View style={styles.successBox}>
            <CheckCircle2 color={p.primaryContainer} size={16} strokeWidth={2.4} />
            <Text style={styles.successText}>{success}</Text>
          </View>
        ) : null}

        <LivelyButton
          label={t('createAccount')}
          loading={loading}
          disabled={!valid}
          onPress={() => void submit()}
        />
      </AuthFullScreenShell>

      <AuthErrorModal
        error={error ?? ''}
        context="register"
        emailHint={trimmedEmail}
        onClose={() => setError(null)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  segmentWrap: {
    flexDirection: 'row',
    backgroundColor: p.surfaceContainerLow,
    borderRadius: radii.full,
    padding: 4,
    borderWidth: 1,
    borderColor: p.surfaceContainerHigh,
  },
  segmentBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentBtnActive: {
    backgroundColor: p.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: p.surfaceContainerHigh,
    ...elevation.floating,
  },
  segmentText: { fontFamily: fonts.semibold, color: p.onSurfaceVariant, fontSize: 13.5 },
  segmentTextActive: { fontFamily: fonts.extrabold, color: p.primary },
  formStack: { gap: 12 },
  fieldGroup: { gap: 6 },
  labelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { fontFamily: fonts.bold, color: p.onSurface, fontSize: 13 },
  hintTag: { fontFamily: fonts.semibold, color: p.onSurfaceVariant, fontSize: 11.5 },
  termsCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: p.surfaceContainerLow,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: p.surfaceContainerHigh,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
  },
  termsText: {
    flex: 1,
    fontFamily: fonts.medium,
    color: p.onSurfaceVariant,
    fontSize: 12,
    lineHeight: 17,
  },
  errorBox: {
    backgroundColor: semantic.danger.bg,
    borderWidth: 1,
    borderColor: semantic.danger.border,
    borderRadius: radii.md,
    padding: 11,
  },
  errorText: { fontFamily: fonts.semibold, color: semantic.danger.fg, fontSize: 12.5 },
  successBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: semantic.success.bg,
    borderWidth: 1,
    borderColor: semantic.success.border,
    borderRadius: radii.md,
    padding: 11,
  },
  successText: { flex: 1, fontFamily: fonts.bold, color: semantic.success.fg, fontSize: 12.5 },
  pressed: { opacity: 0.84, transform: [{ scale: 0.985 }] },
  progressStrip: {
    flexDirection: 'row',
    gap: 8,
  },
  progressChip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 7,
    borderRadius: radii.full,
    backgroundColor: p.surfaceContainerLow,
    borderWidth: 1,
    borderColor: p.surfaceContainerHigh,
  },
  progressChipDone: {
    backgroundColor: semantic.brand.bg,
    borderColor: semantic.brand.border,
  },
  progressDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: p.outlineVariant,
  },
  progressDotDone: { backgroundColor: p.primaryContainer },
  progressLabel: {
    fontFamily: fonts.bold,
    fontSize: 11.5,
    color: p.onSurfaceVariant,
  },
  progressLabelDone: { color: p.primary },
});
