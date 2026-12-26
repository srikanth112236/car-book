import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { Banknote, CheckCircle2, ChevronRight, CreditCard, Smartphone, Ticket } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScreenHeader } from '../../components/ScreenHeader';
import { useI18n } from '../../lib/i18n';
import { colors, elevation, fonts, radii, spacing } from '../../theme/tokens';

const p = colors.light;
const PAYMENT_PREF_KEY = 'wh_payment_pref_v1';

type PaymentMode = 'online' | 'cash';

export default function PaymentMethodsScreen() {
  const { t } = useI18n();
  const [defaultMode, setDefaultMode] = useState<PaymentMode>('online');
  const [upiId, setUpiId] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void SecureStore.getItemAsync(PAYMENT_PREF_KEY)
      .then((raw) => {
        if (!raw) return;
        const parsed = JSON.parse(raw) as { defaultMode?: PaymentMode; upiId?: string };
        if (parsed.defaultMode === 'cash' || parsed.defaultMode === 'online') {
          setDefaultMode(parsed.defaultMode);
        }
        if (typeof parsed.upiId === 'string') setUpiId(parsed.upiId);
      })
      .catch(() => undefined);
  }, []);

  const persist = (mode: PaymentMode, nextUpi: string) => {
    void SecureStore.setItemAsync(
      PAYMENT_PREF_KEY,
      JSON.stringify({ defaultMode: mode, upiId: nextUpi }),
    ).catch(() => undefined);
  };

  const selectMode = (mode: PaymentMode) => {
    void Haptics.selectionAsync().catch(() => undefined);
    setDefaultMode(mode);
    persist(mode, upiId);
    setNotice(`Default set to ${mode === 'online' ? 'Online / UPI' : 'Cash'}.`);
  };

  const saveUpi = () => {
    const clean = upiId.trim().toLowerCase();
    if (clean && !/^[\w.\-]{2,256}@[a-zA-Z]{2,64}$/.test(clean)) {
      setError('Enter a valid UPI ID (e.g. name@okaxis).');
      setNotice(null);
      return;
    }
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    setError(null);
    setUpiId(clean);
    persist(defaultMode, clean);
    setNotice(clean ? 'Preferred UPI ID saved on this device.' : 'Saved UPI ID cleared.');
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <ScreenHeader title={t('paymentsRefunds')} subtitle={t('paymentsRefundsSub')} />
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.heroCard}>
          <CreditCard color="#9FFDD3" size={20} strokeWidth={2.3} />
          <View style={styles.heroCopy}>
            <Text style={styles.heroTitle}>
              Default: {defaultMode === 'online' ? 'Online / UPI' : 'Cash'}
            </Text>
            <Text style={styles.heroSub}>
              {upiId ? `UPI ${upiId}` : 'Add a preferred UPI ID for faster checkout'}
            </Text>
          </View>
        </View>

        {notice ? (
          <View style={styles.okBox}>
            <CheckCircle2 color="#047857" size={15} />
            <Text style={styles.okText}>{notice}</Text>
          </View>
        ) : null}

        <View style={styles.card}>
          <Text style={styles.sectionLabel}>DEFAULT CHECKOUT MODE</Text>
          <View style={styles.modeGrid}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: defaultMode === 'online' }}
              onPress={() => selectMode('online')}
              style={[styles.modeTile, defaultMode === 'online' && styles.modeTileActive]}
            >
              <Smartphone
                color={defaultMode === 'online' ? '#051610' : p.primary}
                size={18}
                strokeWidth={2.3}
              />
              <Text style={[styles.modeTitle, defaultMode === 'online' && styles.modeTitleActive]}>
                Online / UPI
              </Text>
              <Text style={styles.modeSub}>Instant receipts</Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: defaultMode === 'cash' }}
              onPress={() => selectMode('cash')}
              style={[styles.modeTile, defaultMode === 'cash' && styles.modeTileActive]}
            >
              <Banknote
                color={defaultMode === 'cash' ? '#051610' : p.primary}
                size={18}
                strokeWidth={2.3}
              />
              <Text style={[styles.modeTitle, defaultMode === 'cash' && styles.modeTitleActive]}>
                Cash
              </Text>
              <Text style={styles.modeSub}>Pay pilot directly</Text>
            </Pressable>
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionLabel}>PREFERRED UPI ID</Text>
          <TextInput
            value={upiId}
            onChangeText={(val) => {
              setUpiId(val);
              setError(null);
            }}
            autoCapitalize="none"
            placeholder="yourname@okaxis"
            placeholderTextColor={p.outline}
            style={styles.input}
          />
          {error ? <Text style={styles.errText}>{error}</Text> : null}
          <Pressable
            accessibilityRole="button"
            onPress={saveUpi}
            style={({ pressed }) => [styles.cta, pressed && styles.pressed]}
          >
            <Text style={styles.ctaText}>Save UPI preference</Text>
          </Pressable>
          <Text style={styles.hint}>
            Payments are processed securely inside checkout; Kwiqdo never stores card numbers or
            UPI PINs on your device.
          </Text>
        </View>

        <View style={styles.menuCard}>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/pass')}
            style={[styles.menuRow, styles.rowBorder]}
          >
            <Ticket color={p.primary} size={17} />
            <View style={styles.menuCopy}>
              <Text style={styles.menuTitle}>Kwiqdo Pass &amp; Autopay</Text>
              <Text style={styles.menuSub}>Manage subscription &amp; receipts</Text>
            </View>
            <ChevronRight color={p.outline} size={17} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/(tabs)/bookings')}
            style={styles.menuRow}
          >
            <CreditCard color={p.primary} size={17} />
            <View style={styles.menuCopy}>
              <Text style={styles.menuTitle}>GST Ride Receipts</Text>
              <Text style={styles.menuSub}>View fare breakdowns &amp; refunds</Text>
            </View>
            <ChevronRight color={p.outline} size={17} />
          </Pressable>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background },
  scroll: { paddingHorizontal: spacing.pageMargin, gap: 10, paddingBottom: 36 },
  heroCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    backgroundColor: '#051610',
    borderRadius: radii.xl,
    padding: 15,
    ...elevation.floating,
  },
  heroCopy: { flex: 1, gap: 2 },
  heroTitle: { fontFamily: fonts.extrabold, fontSize: 15.5, color: '#FFFFFF' },
  heroSub: { fontFamily: fonts.medium, fontSize: 11.5, color: '#A7F3D0' },
  okBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: '#ECFDF5',
    borderRadius: radii.md,
    padding: 10,
  },
  okText: { flex: 1, fontFamily: fonts.bold, fontSize: 12.5, color: '#065F46' },
  card: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    padding: 14,
    gap: 10,
  },
  sectionLabel: { fontFamily: fonts.bold, fontSize: 10, letterSpacing: 0.7, color: p.outline },
  modeGrid: { flexDirection: 'row', gap: 8 },
  modeTile: {
    flex: 1,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    backgroundColor: p.surfaceContainerLow,
    padding: 12,
    gap: 3,
  },
  modeTileActive: { backgroundColor: '#9FFDD3', borderColor: '#34D399' },
  modeTitle: { fontFamily: fonts.extrabold, fontSize: 13.5, color: p.onSurface },
  modeTitleActive: { color: '#051610' },
  modeSub: { fontFamily: fonts.medium, fontSize: 11, color: p.onSurfaceVariant },
  input: {
    minHeight: 46,
    borderRadius: radii.md,
    backgroundColor: p.surfaceContainerLow,
    paddingHorizontal: 12,
    fontFamily: fonts.medium,
    fontSize: 13.5,
    color: p.onSurface,
  },
  errText: { fontFamily: fonts.semibold, fontSize: 12, color: '#B91C1C' },
  hint: { fontFamily: fonts.regular, fontSize: 11.5, lineHeight: 16, color: p.onSurfaceVariant },
  cta: {
    minHeight: 46,
    borderRadius: radii.full,
    backgroundColor: p.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaText: { fontFamily: fonts.bold, fontSize: 13.5, color: '#FFFFFF' },
  menuCard: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    overflow: 'hidden',
  },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: p.outlineVariant },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  menuCopy: { flex: 1, gap: 1 },
  menuTitle: { fontFamily: fonts.bold, fontSize: 13.5, color: p.onSurface },
  menuSub: { fontFamily: fonts.medium, fontSize: 11.5, color: p.onSurfaceVariant },
  pressed: { opacity: 0.78 },
});
