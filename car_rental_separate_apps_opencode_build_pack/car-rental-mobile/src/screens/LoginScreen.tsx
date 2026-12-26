import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import {
  ArrowRight,
  Building2,
  ChevronRight,
  Lock,
  Mail,
  Smartphone,
} from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { api } from '../api/client';
import {
  useSession,
  WorkspaceSelectionError,
  type WorkspaceChoice,
} from '../auth/SessionContext';
import { AuthErrorModal } from '../components/ui/AuthErrorModal';
import { AuthFullScreenShell } from '../components/ui/AuthFullScreenShell';
import { LivelyButton, LivelyInput } from '../components/ui/LivelyAuth';
import { colors, elevation, fonts, radii, semantic, spacing } from '../theme/tokens';

const p = colors.light;

export function LoginScreen() {
  const { signIn } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [workspaces, setWorkspaces] = useState<WorkspaceChoice[]>([]);
  const [selectedCompanyId, setSelectedCompanyId] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');

  const trimmed = email.trim();
  const idValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed) || /^[6-9][0-9]{9}$/.test(trimmed);
  const canSubmit = trimmed.length > 0 && password.length > 0 && !busy;
  const needsVerification = error.toLowerCase().includes('verif');
  const needsRegister =
    error.toLowerCase().includes('not found') || error.toLowerCase().includes('register first');

  const submit = async (overrideCompanyId?: string) => {
    if (!trimmed || !password) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    setBusy(true);
    setError('');
    setInfo('');
    try {
      await signIn(trimmed, password, overrideCompanyId ?? selectedCompanyId);
    } catch (err) {
      if (err instanceof WorkspaceSelectionError && err.workspaces.length > 0) {
        setWorkspaces(err.workspaces);
        setSelectedCompanyId(err.workspaces[0].companyId);
        setError('Select your workspace below to finish signing in.');
      } else {
        setError(err instanceof Error ? err.message : 'Sign-in failed');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleResendVerification = async () => {
    const cleanEmail = trimmed.toLowerCase();
    if (!cleanEmail.includes('@') || resending) return;
    setResending(true);
    setInfo('');
    try {
      await api('/portal/auth/resend-verification', {
        method: 'POST',
        skipAuthRefresh: true,
        body: { email: cleanEmail },
      });
      try {
        const dev = await api<{ token?: string }>(
          `/portal/auth/dev/verification?email=${encodeURIComponent(cleanEmail)}`,
          { skipAuthRefresh: true },
        );
        if (dev?.token) {
          await api('/auth/verify-email', {
            method: 'POST',
            skipAuthRefresh: true,
            body: { token: dev.token },
          });
          setError('');
          setInfo('Email verified in dev mode. Signing you in…');
          await submit();
          return;
        }
      } catch {
        // Production: user verifies via email link.
      }
      setInfo('Verification link sent. Check your inbox, then sign in.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not resend verification email');
    } finally {
      setResending(false);
    }
  };

  return (
    <>
      <AuthFullScreenShell
        eyebrow="City mobility"
        headline="Move smarter across your city."
        badgeText="30-day session"
        statusText="Bikes, autos & cabs · Live ETA"
      >
        <View style={styles.segmentWrap}>
          <View style={[styles.segmentBtn, styles.segmentBtnActive]}>
            <Text style={[styles.segmentText, styles.segmentTextActive]}>Sign In</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              router.replace('/(auth)/register');
            }}
            style={({ pressed }) => [styles.segmentBtn, pressed && styles.pressed]}
          >
            <Text style={styles.segmentText}>Create Account</Text>
          </Pressable>
        </View>

        <View style={styles.formStack}>
          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Email or mobile</Text>
            <LivelyInput
              icon={<Mail color={p.onSurfaceVariant} size={18} strokeWidth={2.1} />}
              placeholder="name@example.com or 9876543210"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              textContentType="username"
              valid={idValid}
              value={email}
              onChangeText={(val) => {
                setEmail(val);
                if (error) setError('');
                if (info) setInfo('');
              }}
              returnKeyType="next"
            />
          </View>

          <View style={styles.fieldGroup}>
            <View style={styles.labelRow}>
              <Text style={styles.label}>Password</Text>
              <Pressable
                accessibilityRole="button"
                hitSlop={10}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  router.push({
                    pathname: '/(auth)/forgot-password',
                    params: email.includes('@') ? { email: trimmed } : undefined,
                  });
                }}
              >
                <Text style={styles.forgotLink}>Forgot password?</Text>
              </Pressable>
            </View>
            <LivelyInput
              icon={<Lock color={p.onSurfaceVariant} size={18} strokeWidth={2.1} />}
              placeholder="Enter your password"
              isPassword
              autoCapitalize="none"
              textContentType="password"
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
        </View>

        {workspaces.length > 0 ? (
          <View style={styles.workspaceBox}>
            <View style={styles.workspaceHeader}>
              <Building2 color={p.primary} size={15} strokeWidth={2.2} />
              <Text style={styles.workspaceTitle}>Choose workspace</Text>
            </View>
            <View style={styles.workspaceList}>
              {workspaces.map((ws) => {
                const active = selectedCompanyId === ws.companyId;
                return (
                  <Pressable
                    key={ws.companyId}
                    onPress={() => {
                      void Haptics.selectionAsync().catch(() => undefined);
                      setSelectedCompanyId(ws.companyId);
                      void submit(ws.companyId);
                    }}
                    style={({ pressed }) => [
                      styles.workspaceChip,
                      active && styles.workspaceChipActive,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text
                      style={[
                        styles.workspaceChipText,
                        active && styles.workspaceChipTextActive,
                      ]}
                    >
                      {ws.name || ws.slug || ws.companyId}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}

        {error ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{error}</Text>
            {needsRegister ? (
              <Pressable
                onPress={() => router.replace('/(auth)/register')}
                style={({ pressed }) => [styles.resendBtn, pressed && styles.pressed]}
              >
                <Text style={styles.resendText}>Create Account First</Text>
                <ArrowRight color={semantic.danger.fg} size={13} strokeWidth={2.4} />
              </Pressable>
            ) : null}
            {needsVerification && email.includes('@') ? (
              <Pressable
                onPress={() => void handleResendVerification()}
                disabled={resending}
                style={({ pressed }) => [styles.resendBtn, pressed && styles.pressed]}
              >
                <Text style={styles.resendText}>
                  {resending ? 'Sending…' : 'Verify / resend verification link'}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {info ? (
          <View style={styles.infoBox}>
            <Text style={styles.infoText}>{info}</Text>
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
          <Text style={styles.dividerLabel}>OR</Text>
          <View style={styles.dividerLine} />
        </View>

        <Pressable
          accessibilityRole="button"
          style={({ pressed }) => [styles.phoneBtn, pressed && styles.pressed]}
          onPress={() => {
            void Haptics.selectionAsync().catch(() => undefined);
            router.push('/(auth)/phone');
          }}
        >
          <View style={styles.phoneBtnLeft}>
            <View style={styles.phoneIconWrap}>
              <Smartphone color={p.primary} size={17} strokeWidth={2.2} />
            </View>
            <View>
              <Text style={styles.phoneBtnText}>Continue with Phone OTP</Text>
              <Text style={styles.phoneBtnSub}>Fastest · no password needed</Text>
            </View>
          </View>
          <ChevronRight color={p.primary} size={18} strokeWidth={2.4} />
        </Pressable>

        <View style={styles.trustFoot}>
          <Text style={styles.trustFootText}>Live GPS</Text>
          <View style={styles.trustDot} />
          <Text style={styles.trustFootText}>GST invoices</Text>
          <View style={styles.trustDot} />
          <Text style={styles.trustFootText}>24/7 SOS</Text>
        </View>
      </AuthFullScreenShell>

      <AuthErrorModal
        error={error}
        context="login"
        emailHint={trimmed}
        onClose={() => setError('')}
        onResendVerify={() => void handleResendVerification()}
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
  formStack: { gap: 14 },
  fieldGroup: { gap: 6 },
  labelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { fontFamily: fonts.bold, color: p.onSurface, fontSize: 13 },
  forgotLink: { fontFamily: fonts.bold, color: p.primary, fontSize: 12.5 },
  workspaceBox: {
    backgroundColor: semantic.brand.bg,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: semantic.brand.border,
    padding: 12,
    gap: 8,
  },
  workspaceHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  workspaceTitle: { fontFamily: fonts.bold, color: p.primary, fontSize: 13 },
  workspaceList: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  workspaceChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radii.full,
    backgroundColor: p.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: p.outlineVariant,
  },
  workspaceChipActive: { backgroundColor: p.primary, borderColor: p.primary },
  workspaceChipText: { fontFamily: fonts.bold, color: p.onSurface, fontSize: 12.5 },
  workspaceChipTextActive: { color: p.onPrimary },
  errorBox: {
    backgroundColor: semantic.danger.bg,
    borderWidth: 1,
    borderColor: semantic.danger.border,
    borderRadius: radii.md,
    padding: 11,
    gap: 8,
  },
  errorText: { fontFamily: fonts.semibold, color: semantic.danger.fg, fontSize: 12.5, lineHeight: 18 },
  resendBtn: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: p.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: semantic.danger.border,
    borderRadius: radii.sm,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  resendText: { fontFamily: fonts.bold, color: semantic.danger.fg, fontSize: 12 },
  infoBox: {
    backgroundColor: semantic.success.bg,
    borderWidth: 1,
    borderColor: semantic.success.border,
    borderRadius: radii.md,
    padding: 11,
  },
  infoText: { fontFamily: fonts.semibold, color: semantic.success.fg, fontSize: 12.5 },
  dividerRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  dividerLine: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: p.outlineVariant },
  dividerLabel: { fontFamily: fonts.bold, color: p.outline, fontSize: 11, letterSpacing: 1 },
  phoneBtn: {
    backgroundColor: p.surfaceContainerLow,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    borderRadius: radii.lg,
    minHeight: 58,
    paddingHorizontal: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  phoneBtnLeft: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  phoneIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: semantic.brand.bg,
    borderWidth: 1,
    borderColor: semantic.brand.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  phoneBtnText: { fontFamily: fonts.bold, color: p.onSurface, fontSize: 14 },
  phoneBtnSub: { fontFamily: fonts.medium, color: p.onSurfaceVariant, fontSize: 11.5 },
  pressed: { opacity: 0.84, transform: [{ scale: 0.985 }] },
  trustFoot: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingTop: 2,
  },
  trustFootText: {
    fontFamily: fonts.semibold,
    color: p.outline,
    fontSize: 11.5,
  },
  trustDot: {
    width: 3,
    height: 3,
    borderRadius: 2,
    backgroundColor: p.outlineVariant,
  },
});
