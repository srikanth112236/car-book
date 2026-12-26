import * as Haptics from 'expo-haptics';
import { Check, Globe } from 'lucide-react-native';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScreenHeader } from '../../components/ScreenHeader';
import { showToast } from '../../components/ui/FloatingToast';
import { LANGUAGE_OPTIONS, useI18n, type LanguageCode } from '../../lib/i18n';
import { colors, elevation, fonts, radii, spacing } from '../../theme/tokens';

const p = colors.light;

export default function LanguageSettingsScreen() {
  const { lang, setLanguage, t } = useI18n();

  const choose = (code: LanguageCode, label: string) => {
    void Haptics.selectionAsync().catch(() => undefined);
    void setLanguage(code);
    showToast(`Language set to ${label}`);
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <ScreenHeader title={t('languageRegion')} subtitle={t('languageRegionSub')} />
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.heroCard}>
          <Globe color="#9FFDD3" size={20} strokeWidth={2.3} />
          <View style={styles.heroCopy}>
            <Text style={styles.heroTitle}>India · INR (₹)</Text>
            <Text style={styles.heroSub}>Time zone IST (UTC+05:30)</Text>
          </View>
        </View>

        <View style={styles.card}>
          {LANGUAGE_OPTIONS.map((item, idx) => {
            const active = lang === item.code;
            return (
              <Pressable
                key={item.code}
                accessibilityRole="radio"
                accessibilityState={{ selected: active }}
                onPress={() => choose(item.code, item.label)}
                style={[styles.row, idx < LANGUAGE_OPTIONS.length - 1 && styles.rowBorder]}
              >
                <View style={styles.copy}>
                  <Text style={styles.label}>{item.label}</Text>
                  <Text style={styles.native}>{item.native}</Text>
                </View>
                {active ? (
                  <View style={styles.checkWrap}>
                    <Check color="#051610" size={14} strokeWidth={3} />
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </View>
        <Text style={styles.hint}>
          Updates immediately across Profile, Saved Addresses &amp; key navigation labels.
        </Text>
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
  card: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: p.outlineVariant },
  copy: { flex: 1, gap: 1 },
  label: { fontFamily: fonts.bold, fontSize: 13.5, color: p.onSurface },
  native: { fontFamily: fonts.medium, fontSize: 12, color: p.onSurfaceVariant },
  checkWrap: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#9FFDD3',
    alignItems: 'center',
    justifyContent: 'center',
  },
  hint: {
    fontFamily: fonts.regular,
    fontSize: 11.5,
    lineHeight: 16,
    color: p.onSurfaceVariant,
    paddingHorizontal: 4,
  },
});
