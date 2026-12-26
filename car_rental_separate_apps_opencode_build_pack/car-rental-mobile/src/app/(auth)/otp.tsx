import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { RefreshCw, Sparkles } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { api, DEFAULT_COMPANY_ID } from '../../api/client';
import { useSession } from '../../auth/SessionContext';
import { LoginJourneyLoader } from '../../components/LoginJourneyLoader';
import { AuthErrorModal } from '../../components/ui/AuthErrorModal';
import { AuthFullScreenShell } from '../../components/ui/AuthFullScreenShell';
import { LivelyButton } from '../../components/ui/LivelyAuth';
import { useI18n } from '../../lib/i18n';
import { colors, fonts, radii, semantic, spacing } from '../../theme/tokens';

const p = colors.light;
const OTP_LENGTH = 6;
const SLOTS = [0, 1, 2, 3, 4, 5] as const;

export default function OtpScreen() {
  const { phone, devOtp, devOffline } = useLocalSearchParams<{
    phone?: string;
    devOtp?: string;
    devOffline?: string;
  }>();
  const { signInWithOtp } = useSession();
  const { t } = useI18n();
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const lastSubmittedCodeRef = useRef<string | null>(null);

  const [code, setCode] = useState('');
  const [focused, setFocused] = useState(true);
  const [secondsLeft, setSecondsLeft] = useState(30);
  const [currentDevOtp, setCurrentDevOtp] = useState<string | undefined>(devOtp);
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [showJourney, setShowJourney] = useState(false);

  const handleJourneyDone = useCallback(() => {
    router.replace('/(tabs)/home');
  }, []);

  const digits = code.replace(/\D/g, '').slice(0, OTP_LENGTH);
  const valid = digits.length === OTP_LENGTH;

  // Auto-focus OTP field reliably on screen mount.
  useEffect(() => {
    const t = setTimeout(() => {
      inputRef.current?.focus();
    }, 180);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (secondsLeft <= 0) return;
    const t = setTimeout(() => setSecondsLeft((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [secondsLeft]);

  const verifyCode = useCallback(
    async (targetCode: string) => {
      if (targetCode.length !== OTP_LENGTH || !phone || loading) return;
      setLoading(true);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
      try {
        await signInWithOtp(phone, targetCode);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
          () => undefined,
        );
        setShowJourney(true);
      } catch (e) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(
          () => undefined,
        );
        const msg = e instanceof Error ? e.message : 'Invalid or expired OTP.';
        const offline =
          msg.toLowerCase().includes('network') ||
          msg.toLowerCase().includes('fetch') ||
          msg.toLowerCase().includes('abort') ||
          msg.toLowerCase().includes('timeout');
        if (__DEV__ && offline) {
          setModalError(
            'Local backend (http://192.168.1.5:4100) is not running. Start car-rental-backend to complete live OTP sign-in.',
          );
        } else {
          setModalError(msg);
        }
      } finally {
        setLoading(false);
      }
    },
    [phone, loading, signInWithOtp],
  );

  // Auto-submit the instant all 6 digits are entered (manual typing, paste, SMS autofill, or DEV tap).
  useEffect(() => {
    if (digits.length < OTP_LENGTH) {
      lastSubmittedCodeRef.current = null;
      return;
    }
    if (lastSubmittedCodeRef.current === digits) return;
    lastSubmittedCodeRef.current = digits;
    void verifyCode(digits);
  }, [digits, verifyCode]);

  const onResend = async () => {
    if (!phone || resending) return;
    void Haptics.selectionAsync().catch(() => undefined);
    setResending(true);
    try {
      const res = await api<{ success: boolean; expiresInSec: number; devOtp?: string }>(
        '/portal/auth/otp/request',
        {
          method: 'POST',
          skipAuthRefresh: true,
          body: { phone, companyId: DEFAULT_COMPANY_ID },
        },
      );
      if (res?.devOtp) setCurrentDevOtp(res.devOtp);
      setCode('');
      lastSubmittedCodeRef.current = null;
      setSecondsLeft(30);
      inputRef.current?.focus();
    } catch (e) {
      setModalError(e instanceof Error ? e.message : 'Unable to resend OTP.');
    } finally {
      setResending(false);
    }
  };

  if (showJourney) {
    return <LoginJourneyLoader onDone={handleJourneyDone} />;
  }

  return (
    <>
      <AuthFullScreenShell
        eyebrow={t('autoVerifyOtp')}
        headline={t('enterOtpCode')}
        badgeText={t('autoSubmit')}
        statusText={
          phone ? `Sent to +91 ${phone} · Auto-signs in` : 'Auto-signs in once all 6 digits entered'
        }
        compactHero
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/(auth)/phone'))}
      >
        {currentDevOtp ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              setCode(currentDevOtp);
            }}
            style={({ pressed }) => [styles.devChip, pressed && styles.pressed]}
          >
            <Sparkles color={p.primaryContainer} size={14} strokeWidth={2.4} />
            <Text style={styles.devChipText}>
              DEV OTP: {currentDevOtp}
              {devOffline === '1' ? ' (Offline preview)' : ''} · Tap to auto-fill
            </Text>
          </Pressable>
        ) : null}

        {/* 6 Individual Tactile Digit Boxes driven by hidden auto-focused input */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Enter 6-digit one-time password"
          onPress={() => inputRef.current?.focus()}
          style={styles.otpTapArea}
        >
          <View style={styles.slotsRow}>
            {SLOTS.map((index) => {
              const char = digits[index] ?? '';
              const isActive =
                focused && (index === digits.length || (digits.length === OTP_LENGTH && index === OTP_LENGTH - 1));
              const isFilled = char.length > 0;
              return (
                <View
                  key={index}
                  style={[
                    styles.slot,
                    isFilled && styles.slotFilled,
                    isActive && styles.slotActive,
                  ]}
                >
                  <Text style={styles.slotText}>{char || (isActive ? '|' : '')}</Text>
                </View>
              );
            })}
          </View>

          <TextInput
            ref={inputRef}
            accessibilityLabel="One-time password"
            keyboardType="number-pad"
            textContentType="oneTimeCode"
            autoComplete="sms-otp"
            autoFocus
            maxLength={OTP_LENGTH}
            value={digits}
            onChangeText={(val) => setCode(val.replace(/\D/g, '').slice(0, OTP_LENGTH))}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            caretHidden
            style={styles.hiddenInput}
          />
        </Pressable>

        {loading ? (
          <View style={styles.verifyingRow}>
            <ActivityIndicator size="small" color={p.primary} />
            <Text style={styles.verifyingText}>{t('verifyingAndSigningIn')}</Text>
          </View>
        ) : (
          <Text style={styles.helperText}>
            {t('otpAutoSignInHint')}
          </Text>
        )}

        <LivelyButton
          label={loading ? t('verifying') : t('verifySignIn')}
          loading={loading}
          disabled={!valid}
          onPress={() => void verifyCode(digits)}
        />

        <View style={styles.footerRow}>
          <Pressable
            accessibilityRole="button"
            disabled={secondsLeft > 0 || resending}
            onPress={() => void onResend()}
            style={({ pressed }) => [styles.footerBtn, pressed && styles.pressed]}
          >
            <RefreshCw
              color={secondsLeft > 0 || resending ? p.outline : p.primary}
              size={14}
              strokeWidth={2.2}
            />
            <Text
              style={[
                styles.footerLink,
                (secondsLeft > 0 || resending) && styles.footerDisabled,
              ]}
            >
              {resending
                ? t('sending')
                : secondsLeft > 0
                  ? `${t('resendOtp')} (${secondsLeft}s)`
                  : t('resendOtp')}
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              router.back();
            }}
            style={({ pressed }) => [styles.footerBtn, pressed && styles.pressed]}
          >
            <Text style={styles.footerLink}>{t('changeNumber')}</Text>
          </Pressable>
        </View>
      </AuthFullScreenShell>

      {modalError ? (
        <AuthErrorModal
          error={modalError}
          context="login"
          onClose={() => {
            setModalError(null);
            inputRef.current?.focus();
          }}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  devChip: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: semantic.brand.bg,
    borderWidth: 1,
    borderColor: semantic.brand.border,
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radii.full,
  },
  devChipText: {
    fontFamily: fonts.bold,
    fontSize: 11.5,
    color: p.primary,
    fontVariant: ['tabular-nums'],
  },
  otpTapArea: {
    position: 'relative',
    paddingVertical: 4,
  },
  slotsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  slot: {
    flex: 1,
    minHeight: 58,
    borderRadius: radii.md,
    backgroundColor: p.surfaceContainerLow,
    borderWidth: 1.5,
    borderColor: p.outlineVariant,
    alignItems: 'center',
    justifyContent: 'center',
  },
  slotFilled: {
    backgroundColor: semantic.brand.bg,
    borderColor: p.primaryContainer,
  },
  slotActive: {
    backgroundColor: p.surfaceContainerLowest,
    borderColor: p.primary,
    borderWidth: 2,
  },
  slotText: {
    fontFamily: fonts.extrabold,
    fontSize: 22,
    color: p.onSurface,
    fontVariant: ['tabular-nums'],
  },
  hiddenInput: {
    position: 'absolute',
    width: 1,
    height: 1,
    opacity: 0,
  },
  verifyingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 20,
  },
  verifyingText: {
    fontFamily: fonts.bold,
    fontSize: 12.5,
    color: p.primary,
  },
  helperText: {
    fontFamily: fonts.medium,
    fontSize: 12,
    color: p.onSurfaceVariant,
    textAlign: 'center',
    minHeight: 20,
  },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 4,
  },
  footerBtn: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  footerLink: {
    fontFamily: fonts.bold,
    fontSize: 13,
    color: p.primary,
    fontVariant: ['tabular-nums'],
  },
  footerDisabled: { color: p.outline },
  pressed: { opacity: 0.84, transform: [{ scale: 0.98 }] },
});
