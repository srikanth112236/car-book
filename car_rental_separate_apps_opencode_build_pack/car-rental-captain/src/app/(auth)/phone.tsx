import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ArrowLeft, MessageSquare, Smartphone } from 'lucide-react-native';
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
import Animated, { FadeInDown, FadeInUp } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DEFAULT_COMPANY_ID } from '../../api/client';
import { useSession } from '../../auth/SessionContext';
import { AuthHeroBackdrop } from '../../components/ui/AuthHeroBackdrop';
import { LivelyButton, LivelyInput } from '../../components/ui/LivelyAuth';
import { CAPTAIN_LANGUAGES, useCaptainI18n } from '../../lib/language';
import { fonts, radii } from '../../theme/tokens';

const INK = '#0B1712';
const INK_MUTED = '#4F5E57';
const ACCENT = '#005D42';
const INDIAN_MOBILE_RE = /^[6-9][0-9]{9}$/;

export default function CaptainPhoneSignInScreen() {
  const { requestOtp } = useSession();
  const { lang, setLanguage } = useCaptainI18n();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [phone, setPhone] = useState('');
  const [channel, setChannel] = useState<'sms' | 'whatsapp'>('sms');
  const [showWorkspace, setShowWorkspace] = useState(false);
  const [companyId, setCompanyId] = useState(DEFAULT_COMPANY_ID);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const digits = phone.replace(/\D/g, '').slice(0, 10);
  const valid = INDIAN_MOBILE_RE.test(digits);

  const handleContinue = async () => {
    if (!valid || loading) return;
    setLoading(true);
    setError(null);
    const activeCompany = companyId.trim() || DEFAULT_COMPANY_ID;
    try {
      const res = await requestOtp(digits, channel, activeCompany);
      const reqId = res.requestId || res.otpRequestId;
      router.push({
        pathname: '/(auth)/otp',
        params: {
          phone: digits,
          channel,
          mode,
          companyId: activeCompany,
          ...(reqId ? { otpRequestId: reqId } : {}),
          ...(res.devOtp ? { devOtp: res.devOtp } : {}),
        },
      });
    } catch (err: any) {
      setError(err?.message || 'Unable to send OTP. Check server connection.');
    } finally {
      setLoading(false);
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
            {/* Top Bar + Title over Hero Backdrop */}
            <Animated.View entering={FadeInDown.duration(260)} style={styles.topArea}>
              <View style={styles.topRow}>
                <Pressable
                  accessibilityRole="button"
                  hitSlop={8}
                  onPress={() => (router.canGoBack() ? router.back() : router.replace('/(auth)/login'))}
                  style={styles.backBtn}
                >
                  <ArrowLeft color="#FFFFFF" size={18} strokeWidth={2.4} />
                </Pressable>
                <Text style={styles.badgePill}>PHONE OTP</Text>
              </View>

              <View style={styles.heroCopy}>
                <Text style={styles.heroTitle}>
                  {mode === 'register' ? 'Join as Pilot' : 'Quick Sign In'}
                </Text>
                <Text style={styles.heroSub}>
                  {mode === 'register'
                    ? 'Verify your mobile to start onboarding.'
                    : 'Instant 10-digit OTP login.'}
                </Text>
              </View>
            </Animated.View>

            {/* Full-Width Premium Bottom Sheet */}
            <Animated.View entering={FadeInUp.delay(40).duration(280)} style={styles.card}>
              <View style={styles.sheetHandle} />

              <View style={styles.modeSwitch} accessibilityRole="tablist">
                <Pressable
                  accessibilityRole="tab"
                  accessibilityState={{ selected: mode === 'login' }}
                  hitSlop={4}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    setMode('login');
                  }}
                  style={[styles.modeTab, mode === 'login' && styles.modeTabActive]}
                >
                  <Text style={[styles.modeTabText, mode === 'login' && styles.modeTabTextActive]}>
                    Sign In
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="tab"
                  accessibilityState={{ selected: mode === 'register' }}
                  hitSlop={4}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    setMode('register');
                  }}
                  style={[styles.modeTab, mode === 'register' && styles.modeTabActive]}
                >
                  <Text style={[styles.modeTabText, mode === 'register' && styles.modeTabTextActive]}>
                    Register
                  </Text>
                </Pressable>
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.langRow}
              >
                {CAPTAIN_LANGUAGES.map((opt) => {
                  const active = lang === opt.id;
                  return (
                    <Pressable
                      key={opt.id}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      hitSlop={4}
                      onPress={() => {
                        void Haptics.selectionAsync().catch(() => undefined);
                        void setLanguage(opt.id);
                      }}
                      style={[styles.langChip, active && styles.langChipActive]}
                    >
                      <Text style={[styles.langText, active && styles.langTextActive]} numberOfLines={1}>
                        {opt.native}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              <View style={styles.fieldGroup}>
                <Text style={styles.label}>Mobile Number</Text>
                <LivelyInput
                  prefix="+91"
                  placeholder="9876543210"
                  keyboardType="phone-pad"
                  maxLength={10}
                  valid={valid}
                  value={digits}
                  onChangeText={(val) => {
                    setPhone(val);
                    if (error) setError(null);
                  }}
                  autoFocus
                  returnKeyType="done"
                  onSubmitEditing={() => {
                    if (valid) void handleContinue();
                  }}
                />
              </View>

              <View style={styles.fieldGroup}>
                <Text style={styles.label}>Receive OTP via</Text>
                <View style={styles.channelRow}>
                  {(['sms', 'whatsapp'] as const).map((ch) => {
                    const active = channel === ch;
                    return (
                      <Pressable
                        key={ch}
                        accessibilityRole="button"
                        hitSlop={4}
                        onPress={() => {
                          void Haptics.selectionAsync().catch(() => undefined);
                          setChannel(ch);
                        }}
                        style={[styles.channelChip, active && styles.channelActive]}
                      >
                        {ch === 'sms' ? (
                          <Smartphone color={active ? ACCENT : INK_MUTED} size={15} strokeWidth={2.2} />
                        ) : (
                          <MessageSquare color={active ? ACCENT : INK_MUTED} size={15} strokeWidth={2.2} />
                        )}
                        <Text style={[styles.channelText, active && styles.channelTextActive]}>
                          {ch === 'sms' ? 'SMS' : 'WhatsApp'}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              <Pressable
                accessibilityRole="button"
                hitSlop={6}
                onPress={() => setShowWorkspace((v) => !v)}
                style={styles.wsToggle}
              >
                <Text style={styles.wsToggleText}>
                  Workspace: {companyId || DEFAULT_COMPANY_ID} {showWorkspace ? '▲' : '▼'}
                </Text>
              </Pressable>

              {showWorkspace ? (
                <TextInput
                  accessibilityLabel="Workspace Company ID"
                  value={companyId}
                  onChangeText={setCompanyId}
                  autoCapitalize="none"
                  placeholder="company_default"
                  placeholderTextColor="#94A39B"
                  style={styles.wsInput}
                />
              ) : null}

              {error ? (
                <View style={styles.errorBox} accessibilityRole="alert">
                  <Text style={styles.errorText}>{error}</Text>
                </View>
              ) : null}

              <LivelyButton
                label={mode === 'register' ? 'Send OTP & Register' : 'Send OTP'}
                loading={loading}
                disabled={!valid || loading}
                onPress={() => void handleContinue()}
              />

              {__DEV__ ? (
                <Pressable
                  accessibilityRole="button"
                  hitSlop={4}
                  onPress={() => {
                    setMode('login');
                    setPhone('9999900001');
                    setCompanyId('comp_demo_seed01');
                    setError(null);
                  }}
                  style={styles.devBtn}
                >
                  <Text style={styles.devBtnText}>
                    DEV: Demo Captain (9999900001 · OTP 123456)
                  </Text>
                </Pressable>
              ) : null}

              <Text style={styles.footerNote}>
                Encrypted session stored securely on your device.
              </Text>
            </Animated.View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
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
    minHeight: 190,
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
  badgePill: {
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
    marginBottom: 2,
  },
  modeSwitch: {
    flexDirection: 'row',
    backgroundColor: '#F2F5F3',
    borderRadius: 10,
    padding: 3,
    borderWidth: 1,
    borderColor: '#DDE5E0',
  },
  modeTab: {
    flex: 1,
    height: 36,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeTabActive: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DDE5E0',
  },
  modeTabText: { fontFamily: fonts.bold, fontSize: 13, color: INK_MUTED },
  modeTabTextActive: { color: ACCENT },
  langRow: { gap: 6, paddingVertical: 1 },
  langChip: {
    paddingHorizontal: 10,
    height: 28,
    borderRadius: radii.full,
    backgroundColor: '#F6F8F7',
    borderWidth: 1,
    borderColor: '#DDE5E0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  langChipActive: { backgroundColor: '#EBF5F0', borderColor: ACCENT },
  langText: { fontFamily: fonts.bold, fontSize: 11, color: INK_MUTED },
  langTextActive: { color: ACCENT },
  fieldGroup: { gap: 4 },
  label: { fontFamily: fonts.bold, fontSize: 12, color: INK },
  channelRow: { flexDirection: 'row', gap: 8 },
  channelChip: {
    flex: 1,
    height: 40,
    borderRadius: 11,
    backgroundColor: '#F6F8F7',
    borderWidth: 1.25,
    borderColor: '#DDE5E0',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  channelActive: { backgroundColor: '#EBF5F0', borderColor: ACCENT },
  channelText: { fontFamily: fonts.bold, fontSize: 12.5, color: INK_MUTED },
  channelTextActive: { color: ACCENT },
  wsToggle: { alignSelf: 'flex-start', paddingVertical: 2 },
  wsToggleText: { fontFamily: fonts.semibold, fontSize: 11.5, color: INK_MUTED },
  wsInput: {
    height: 40,
    borderRadius: 10,
    backgroundColor: '#F6F8F7',
    borderWidth: 1.25,
    borderColor: '#DDE5E0',
    paddingHorizontal: 12,
    fontFamily: fonts.semibold,
    fontSize: 13,
    color: INK,
  },
  errorBox: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: radii.md,
    padding: 10,
  },
  errorText: { fontFamily: fonts.semibold, fontSize: 12, color: '#B91C1C' },
  devBtn: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#BFE0CE',
    backgroundColor: '#EBF5F0',
    paddingVertical: 7,
    alignItems: 'center',
  },
  devBtnText: { fontFamily: fonts.bold, color: ACCENT, fontSize: 11.5 },
  footerNote: {
    fontFamily: fonts.medium,
    fontSize: 11,
    color: INK_MUTED,
    textAlign: 'center',
  },
});
