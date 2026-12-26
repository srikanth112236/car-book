import { router } from 'expo-router';
import { ArrowLeft, ShieldCheck } from 'lucide-react-native';
import { ScrollView, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { formatInrPaise } from '../../../wheelhouse-shared';
import {
  PAYMENTS_GUIDE_EXAMPLE,
  PAYMENTS_GUIDE_SUBTITLE,
  PAYMENTS_GUIDE_TITLE,
  PILOT_PAYMENTS_GUIDE_TOPICS,
  type PaymentsGuideTopic,
} from '../lib/payments-guide-content';
import { colors, fonts, radii, spacing } from '../theme/tokens';

const p = colors.light;

const TONE: Record<
  PaymentsGuideTopic['tone'],
  { bg: string; border: string; accent: string; badgeBg: string; badgeText: string }
> = {
  green: {
    bg: '#F0FDF4',
    border: '#BBF7D0',
    accent: '#047857',
    badgeBg: '#DCFCE7',
    badgeText: '#065F46',
  },
  blue: {
    bg: '#EFF6FF',
    border: '#BFDBFE',
    accent: '#1D4ED8',
    badgeBg: '#DBEAFE',
    badgeText: '#1E40AF',
  },
  amber: {
    bg: '#FFFBEB',
    border: '#FDE68A',
    accent: '#B45309',
    badgeBg: '#FEF3C7',
    badgeText: '#92400E',
  },
  neutral: {
    bg: '#F8FAFC',
    border: '#E2E8F0',
    accent: '#0F172A',
    badgeBg: '#E2E8F0',
    badgeText: '#334155',
  },
};

export default function PilotPaymentsGuideScreen() {
  const insets = useSafeAreaInsets();
  const ex = PAYMENTS_GUIDE_EXAMPLE;

  return (
    <View style={styles.container}>
      <View style={[styles.topBar, { paddingTop: insets.top + 10 }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={() => router.back()}
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <ArrowLeft color={p.onBackground} size={20} strokeWidth={2.4} />
        </Pressable>
        <Text style={styles.topTitle} numberOfLines={1}>
          {PAYMENTS_GUIDE_TITLE}
        </Text>
        <View style={styles.topSpacer} />
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: Math.max(insets.bottom, 16) + 24 },
        ]}
      >
        <View style={styles.hero}>
          <Text style={styles.heroKicker}>PILOT PAYMENTS</Text>
          <Text style={styles.heroTitle}>{PAYMENTS_GUIDE_TITLE}</Text>
          <Text style={styles.heroSub}>{PAYMENTS_GUIDE_SUBTITLE}</Text>
        </View>

        {/* Worked 70/30 example */}
        <View style={styles.exampleCard}>
          <Text style={styles.exampleTitle}>Worked example · ₹100 fare (No Pass, 15% commission)</Text>
          {[
            ['Fare subtotal', ex.fareSubtotalPaise, false],
            ['Platform fee (₹0 with Pass)', ex.platformFeePaise, false],
            ['Total customer fare', ex.totalChargePaise, true],
            ['70% direct to you (Cash / pilot UPI)', ex.pilotDirectPaise, false],
            ['30% company online share', ex.companyCollectPaise, false],
            ['− Ride commission (15%)', ex.commissionPaise, true],
            ['− Platform fee', ex.platformFeePaise, true],
            ['= Excess credited to your Kwiqdo Wallet', ex.pilotWalletCreditPaise, false],
            ['Your net total (direct + wallet)', ex.pilotNetTotalPaise, true],
          ].map(([label, amountPaise, strong]) => (
            <View key={String(label)} style={styles.exampleRow}>
              <Text style={[styles.exampleLabel, strong && styles.exampleStrong]}>{label}</Text>
              <Text style={[styles.exampleValue, strong && styles.exampleStrong]}>
                {formatInrPaise(Number(amountPaise))}
              </Text>
            </View>
          ))}
        </View>

        {PILOT_PAYMENTS_GUIDE_TOPICS.map((topic, index) => {
          const tone = TONE[topic.tone];
          return (
            <View
              key={topic.id}
              style={[styles.topicCard, { backgroundColor: tone.bg, borderColor: tone.border }]}
            >
              <View style={styles.topicHead}>
                <View style={[styles.topicBadge, { backgroundColor: tone.badgeBg }]}>
                  <Text style={[styles.topicBadgeText, { color: tone.badgeText }]}>
                    {index + 1}. {topic.badge}
                  </Text>
                </View>
              </View>
              <Text style={[styles.topicTitle, { color: tone.accent }]}>{topic.title}</Text>
              <Text style={styles.topicBody}>{topic.body}</Text>
              {topic.bullets.map((bullet) => (
                <View key={bullet} style={styles.bulletRow}>
                  <Text style={[styles.bulletDot, { color: tone.accent }]}>•</Text>
                  <Text style={styles.bulletText}>{bullet}</Text>
                </View>
              ))}
            </View>
          );
        })}

        <View style={styles.safeNote}>
          <ShieldCheck color={p.primary} size={15} strokeWidth={2.4} />
          <Text style={styles.safeNoteText}>
            Fares, commission and wallet credits are always calculated on the server from the locked
            ride snapshot. Never collect the company online share in cash.
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.pageMargin,
    paddingBottom: 10,
    gap: 10,
  },
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: radii.full,
    backgroundColor: p.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: '#DDE6DF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  topTitle: {
    flex: 1,
    textAlign: 'center',
    fontFamily: fonts.bold,
    fontSize: 16,
    color: p.onBackground,
  },
  topSpacer: { width: 38 },
  content: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    paddingHorizontal: spacing.pageMargin,
    gap: 12,
  },
  hero: { gap: 4, paddingVertical: 6 },
  heroKicker: {
    fontFamily: fonts.bold,
    fontSize: 10.5,
    letterSpacing: 0.8,
    color: p.primary,
  },
  heroTitle: {
    fontFamily: fonts.extrabold,
    fontSize: 24,
    color: p.onBackground,
    letterSpacing: -0.4,
  },
  heroSub: { fontFamily: fonts.medium, fontSize: 13, color: p.onSurfaceVariant, lineHeight: 18 },
  exampleCard: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: '#DDE6DF',
    padding: 14,
    gap: 6,
  },
  exampleTitle: {
    fontFamily: fonts.bold,
    fontSize: 12.5,
    color: p.onBackground,
    marginBottom: 2,
  },
  exampleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  exampleLabel: {
    flex: 1,
    fontFamily: fonts.medium,
    fontSize: 12,
    color: p.onSurfaceVariant,
  },
  exampleValue: {
    fontFamily: fonts.semibold,
    fontSize: 12,
    color: p.onBackground,
    fontVariant: ['tabular-nums'],
  },
  exampleStrong: { fontFamily: fonts.extrabold, color: '#0F172A' },
  topicCard: {
    borderRadius: radii.xl,
    borderWidth: 1,
    padding: 14,
    gap: 6,
  },
  topicHead: { flexDirection: 'row' },
  topicBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radii.full,
  },
  topicBadgeText: { fontFamily: fonts.bold, fontSize: 9.5, letterSpacing: 0.5 },
  topicTitle: { fontFamily: fonts.extrabold, fontSize: 15, lineHeight: 20 },
  topicBody: { fontFamily: fonts.medium, fontSize: 12.5, lineHeight: 18, color: '#334155' },
  bulletRow: { flexDirection: 'row', gap: 6, alignItems: 'flex-start' },
  bulletDot: { fontFamily: fonts.bold, fontSize: 13, lineHeight: 18 },
  bulletText: { flex: 1, fontFamily: fonts.medium, fontSize: 12, lineHeight: 17, color: '#334155' },
  safeNote: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'flex-start',
    backgroundColor: '#F0FDF4',
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: '#BBF7D0',
    padding: 12,
  },
  safeNoteText: {
    flex: 1,
    fontFamily: fonts.medium,
    fontSize: 11.5,
    lineHeight: 16,
    color: '#065F46',
  },
  pressed: { opacity: 0.8 },
});
