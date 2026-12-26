import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { ShieldCheck, User } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScreenHeader } from '../../components/ScreenHeader';
import { colors, elevation, fonts, radii, spacing } from '../../theme/tokens';
import { useI18n } from '../../lib/i18n';

const p = colors.light;
const CONTACTS_KEY = 'wh_emergency_contacts_v1';

export default function ProfileSetupScreen() {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [emergencyPhone, setEmergencyPhone] = useState('');
  const valid = name.trim().length >= 2;

  const onSave = async () => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    const digits = emergencyPhone.replace(/\D/g, '').slice(0, 10);
    if (digits.length === 10) {
      await SecureStore.setItemAsync(
        CONTACTS_KEY,
        JSON.stringify([{ id: `${Date.now()}`, name: 'Emergency Contact', phone: digits }]),
      ).catch(() => undefined);
    }
    router.push('/(auth)/permissions');
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <ScreenHeader
        title={t('profileSetup')}
        subtitle="Just 2 quick details to begin"
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/login'))}
      />

      <View style={styles.content}>
        <View style={styles.heroCard}>
          <View style={styles.heroIcon}>
            <User color="#9FFDD3" size={20} strokeWidth={2.3} />
          </View>
          <View style={styles.heroCopy}>
            <Text style={styles.heroTitle}>Personalize your rides</Text>
            <Text style={styles.heroSub}>Used on receipts &amp; pilot pickup cards</Text>
          </View>
        </View>

        <View style={styles.card}>
          <View style={styles.field}>
            <Text style={styles.label}>FULL NAME</Text>
            <TextInput
              accessibilityLabel="Full name"
              value={name}
              onChangeText={setName}
              placeholder="Your name"
              placeholderTextColor={p.outline}
              style={styles.input}
            />
          </View>

          <View style={styles.field}>
            <View style={styles.labelRow}>
              <ShieldCheck color={p.primary} size={13} strokeWidth={2.3} />
              <Text style={styles.label}>EMERGENCY CONTACT (OPTIONAL)</Text>
            </View>
            <TextInput
              accessibilityLabel="Emergency contact phone"
              keyboardType="phone-pad"
              maxLength={10}
              value={emergencyPhone}
              onChangeText={(val) => setEmergencyPhone(val.replace(/\D/g, '').slice(0, 10))}
              placeholder="10-digit mobile number"
              placeholderTextColor={p.outline}
              style={[styles.input, styles.tabular]}
            />
            <Text style={styles.hint}>
              Automatically synced to Safety &amp; SOS for 1-tap dialing.
            </Text>
          </View>
        </View>
      </View>

      <View style={styles.footer}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: !valid }}
          disabled={!valid}
          onPress={() => void onSave()}
          style={({ pressed }) => [styles.cta, !valid && styles.ctaDisabled, pressed && styles.pressed]}
        >
          <Text style={styles.ctaText}>Save &amp; continue</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background, justifyContent: 'space-between' },
  content: { paddingHorizontal: spacing.pageMargin, gap: 12, paddingTop: 6, flex: 1 },
  heroCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    backgroundColor: '#051610',
    borderRadius: radii.xl,
    padding: 15,
    ...elevation.floating,
  },
  heroIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: 'rgba(159,253,211,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroCopy: { flex: 1, gap: 2 },
  heroTitle: { fontFamily: fonts.extrabold, fontSize: 16, color: '#FFFFFF' },
  heroSub: { fontFamily: fonts.medium, fontSize: 12, color: '#A7F3D0' },
  card: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    padding: 14,
    gap: 14,
  },
  field: { gap: 5 },
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  label: { fontFamily: fonts.bold, fontSize: 10.5, letterSpacing: 0.7, color: p.outline },
  input: {
    minHeight: 48,
    borderRadius: radii.md,
    backgroundColor: p.surfaceContainerLow,
    paddingHorizontal: 14,
    fontFamily: fonts.semibold,
    fontSize: 14.5,
    color: p.onSurface,
  },
  tabular: { fontVariant: ['tabular-nums'] },
  hint: { fontFamily: fonts.regular, fontSize: 11.5, color: p.onSurfaceVariant },
  footer: { paddingHorizontal: spacing.pageMargin, paddingBottom: 14 },
  cta: {
    minHeight: 50,
    borderRadius: radii.full,
    backgroundColor: p.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaDisabled: { opacity: 0.45 },
  ctaText: { fontFamily: fonts.extrabold, fontSize: 15, color: p.onPrimary },
  pressed: { opacity: 0.8 },
});
