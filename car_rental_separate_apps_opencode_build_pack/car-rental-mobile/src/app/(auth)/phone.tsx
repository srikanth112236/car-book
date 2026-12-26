import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { ArrowRight, CheckCircle2, Mail, UserPlus } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { api, DEFAULT_COMPANY_ID } from '../../api/client';
import { AuthErrorModal } from '../../components/ui/AuthErrorModal';
import { AuthFullScreenShell } from '../../components/ui/AuthFullScreenShell';
import { LivelyButton, LivelyInput } from '../../components/ui/LivelyAuth';
import { LANGUAGE_OPTIONS, useI18n } from '../../lib/i18n';
import { colors, fonts, radii, semantic, spacing } from '../../theme/tokens';

const p = colors.light;
type RegStatus = 'idle' | 'checking' | 'registered' | 'unregistered';

const DEV_FALLBACK_OTP = '123456';

function isNetworkError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return msg.includes('network') || msg.includes('fetch') || msg.includes('abort') || msg.includes('timeout');
}

export default function PhoneSignInScreen() {
  const { lang, setLanguage } = useI18n();
  const [phone, setPhone] = useState('');
  const [regStatus, setRegStatus] = useState<RegStatus>('idle');
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const autoSentPhoneRef = useRef<string | null>(null);

  const normalized = phone.replace(/\D/g, '').slice(0, 10);
  const valid = /^[6-9][0-9]{9}$/.test(normalized);

  const sendOtp = useCallback(
    async (targetPhone: string) => {
      setInlineError(null);
      setLoading(true);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
      try {
        const res = await api<{ success: boolean; expiresInSec: number; devOtp?: string }>(
          '/portal/auth/otp/request',
          {
            method: 'POST',
            skipAuthRefresh: true,
            body: { phone: targetPhone, companyId: DEFAULT_COMPANY_ID },
          },
        );
        router.push({
          pathname: '/(auth)/otp',
          params: {
            phone: targetPhone,
            ...(res?.devOtp ? { devOtp: res.devOtp } : {}),
          },
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Unable to send OTP. Please try again.';
        if (msg.toLowerCase().includes('not found') || msg.toLowerCase().includes('register first')) {
          setRegStatus('unregistered');
        }
        setModalError(msg);
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (!valid) {
      autoSentPhoneRef.current = null;
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      setRegStatus('checking');
      void api<{ registered: boolean; active?: boolean }>('/portal/auth/otp/check', {
        method: 'POST',
        skipAuthRefresh: true,
        body: { phone: normalized, companyId: DEFAULT_COMPANY_ID },
      })
        .then((res) => {
          if (cancelled) return;
          if (res?.registered) {
            setRegStatus('registered');
            if (autoSentPhoneRef.current !== normalized) {
              autoSentPhoneRef.current = normalized;
              void sendOtp(normalized);
            }
          } else {
            setRegStatus('unregistered');
          }
        })
        .catch(() => {
          if (!cancelled) setRegStatus('idle');
        });
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [normalized, valid, sendOtp]);

  const effectiveStatus: RegStatus = valid ? regStatus : 'idle';

  const onContinue = () => {
    if (!valid) {
      setInlineError('Enter a valid 10-digit Indian mobile number.');
      return;
    }
    if (effectiveStatus === 'unregistered') {
      setModalError('Account not found. Please register first, then sign in.');
      return;
    }
    if (loading) return;
    autoSentPhoneRef.current = normalized;
    void sendOtp(normalized);
  };

  return (
    <>
      <AuthFullScreenShell
        eyebrow="Instant OTP sign in"
        headline="Sign in with your mobile."
        badgeText="Auto-send"
        statusText="No password · Instant SMS verification"
        compactHero
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/login'))}
      >
        <View style={styles.langRow}>
          {LANGUAGE_OPTIONS.map((opt) => {
            const active = lang === opt.code;
            return (
              <Pressable
                key={opt.code}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  void setLanguage(opt.code);
                }}
                style={({ pressed }) => [
                  styles.langChip,
                  active && styles.langChipActive,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.langText, active && styles.langTextActive]} numberOfLines={1}>
                  {opt.native}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.fieldGroup}>
          <Text style={styles.label}>Registered Mobile Number</Text>
          <LivelyInput
            prefix="+91"
            placeholder="9876543210"
            keyboardType="phone-pad"
            maxLength={10}
            autoFocus
            valid={effectiveStatus === 'registered'}
            value={normalized}
            onChangeText={(val) => {
              setPhone(val);
              if (inlineError) setInlineError(null);
              setRegStatus('idle');
              autoSentPhoneRef.current = null;
            }}
            onSubmitEditing={onContinue}
            returnKeyType="go"
          />
          <Text style={styles.helperText}>
            OTP sends automatically once your 10-digit number is verified.
          </Text>
        </View>

        {effectiveStatus === 'checking' ? (
          <View style={styles.statusRow}>
            <ActivityIndicator size="small" color={p.primary} />
            <Text style={styles.checkingText}>Verifying number…</Text>
          </View>
        ) : null}

        {effectiveStatus === 'registered' ? (
          <View style={styles.foundBox}>
            <CheckCircle2 color={p.primaryContainer} size={16} strokeWidth={2.4} />
            <Text style={styles.foundText}>
              {loading ? 'Account found · Sending OTP…' : 'Account found · Ready to verify'}
            </Text>
          </View>
        ) : null}

        {effectiveStatus === 'unregistered' ? (
          <View style={styles.unregBox}>
            <Text style={styles.unregTitle}>Number not registered yet</Text>
            <Text style={styles.unregDesc}>
              +91 {normalized} is not in Kwiqdo yet. Create your account in 30 seconds.
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                router.push({
                  pathname: '/(auth)/register',
                  params: { phone: normalized },
                });
              }}
              style={({ pressed }) => [styles.registerCta, pressed && styles.pressed]}
            >
              <UserPlus color={p.onPrimary} size={15} strokeWidth={2.3} />
              <Text style={styles.registerCtaText}>Register This Number</Text>
              <ArrowRight color={p.onPrimary} size={15} strokeWidth={2.4} />
            </Pressable>
          </View>
        ) : null}

        {inlineError ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{inlineError}</Text>
          </View>
        ) : null}

        {effectiveStatus !== 'unregistered' ? (
          <LivelyButton
            label={loading ? 'Sending OTP…' : 'Send OTP'}
            loading={loading}
            disabled={!valid || effectiveStatus === 'checking'}
            onPress={onContinue}
          />
        ) : null}

        <View style={styles.altRow}>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              router.replace('/login');
            }}
            style={({ pressed }) => [styles.altChip, pressed && styles.pressed]}
          >
            <Mail color={p.primary} size={14} strokeWidth={2.2} />
            <Text style={styles.altChipText}>Email & Password</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              router.push({
                pathname: '/(auth)/register',
                params: valid ? { phone: normalized } : undefined,
              });
            }}
            style={({ pressed }) => [styles.altChip, pressed && styles.pressed]}
          >
            <UserPlus color={p.primary} size={14} strokeWidth={2.2} />
            <Text style={styles.altChipText}>Create Account</Text>
          </Pressable>
        </View>
      </AuthFullScreenShell>

      {modalError ? (
        <AuthErrorModal
          error={modalError}
          context="login"
          onClose={() => setModalError(null)}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  fieldGroup: { gap: 6 },
  langRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 4,
  },
  langChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.full,
    backgroundColor: p.surfaceContainerLow,
    borderWidth: 1,
    borderColor: p.outlineVariant,
  },
  langChipActive: {
    backgroundColor: p.primary,
    borderColor: p.primary,
  },
  langText: {
    fontFamily: fonts.bold,
    fontSize: 11,
    color: p.onSurface,
  },
  langTextActive: {
    color: p.onPrimary,
  },
  label: { fontFamily: fonts.bold, fontSize: 13, color: p.onSurface },
  helperText: {
    fontFamily: fonts.medium,
    fontSize: 11.5,
    color: p.onSurfaceVariant,
    lineHeight: 16,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 4,
  },
  checkingText: { fontFamily: fonts.semibold, fontSize: 12.5, color: p.onSurfaceVariant },
  foundBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: semantic.success.bg,
    borderWidth: 1,
    borderColor: semantic.success.border,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
  },
  foundText: { fontFamily: fonts.bold, fontSize: 12.5, color: semantic.success.fg },
  unregBox: {
    backgroundColor: semantic.danger.bg,
    borderColor: semantic.danger.border,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.md,
    gap: spacing.sm,
  },
  unregTitle: { fontFamily: fonts.bold, fontSize: 13.5, color: semantic.danger.fg },
  unregDesc: {
    fontFamily: fonts.medium,
    fontSize: 12.5,
    color: semantic.danger.fg,
    lineHeight: 18,
  },
  registerCta: {
    minHeight: 46,
    borderRadius: radii.full,
    backgroundColor: p.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 2,
  },
  registerCtaText: { fontFamily: fonts.bold, fontSize: 13.5, color: p.onPrimary },
  errorBox: {
    backgroundColor: semantic.danger.bg,
    borderWidth: 1,
    borderColor: semantic.danger.border,
    borderRadius: radii.md,
    padding: 11,
  },
  errorText: { fontFamily: fonts.semibold, fontSize: 12.5, color: semantic.danger.fg },
  altRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    paddingTop: 2,
  },
  altChip: {
    flex: 1,
    minHeight: 44,
    borderRadius: radii.full,
    backgroundColor: p.surfaceContainerLow,
    borderWidth: 1,
    borderColor: p.surfaceContainerHigh,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  altChipText: { fontFamily: fonts.bold, fontSize: 12.5, color: p.primary },
  pressed: { opacity: 0.84, transform: [{ scale: 0.985 }] },
});
