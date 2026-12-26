import Constants from 'expo-constants';
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileText,
  Globe,
  HelpCircle,
  Info,
  LifeBuoy,
  Mail,
  Phone,
  RefreshCw,
  Search,
  Shield,
  Sparkles,
} from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import {
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CardSkeleton, ShimmerProvider } from '../components/Skeleton';
import {
  FALLBACK_APP_INFO,
  normalizeInfoTab,
  useAppInfoQuery,
  type AppInfoDocument,
  type AppInfoFaqItem,
  type InfoTabKey,
} from '../lib/app-info';
import { getInfoUiLabels, getLocalizedAppInfo } from '../lib/app-info-i18n';
import { useI18n } from '../lib/i18n';
import { colors, elevation, fonts, radii, spacing } from '../theme/tokens';

const p = colors.light;

const TABS: { key: InfoTabKey; label: string }[] = [
  { key: 'faq', label: 'FAQ' },
  { key: 'terms', label: 'Terms' },
  { key: 'privacy', label: 'Privacy' },
  { key: 'about', label: 'About' },
];

const shortDateFormatter = new Intl.DateTimeFormat('en-IN', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});

function formatDocDate(raw?: string): string {
  if (!raw) return '—';
  const parsed = new Date(raw);
  if (!Number.isFinite(parsed.getTime())) return raw;
  return shortDateFormatter.format(parsed);
}

function DocumentTabView({
  doc,
  openId,
  onToggle,
  footerAction,
  keyTakeawaysLabel,
}: {
  doc: AppInfoDocument;
  openId: string | null;
  onToggle: (id: string) => void;
  footerAction?: React.ReactNode;
  keyTakeawaysLabel: string;
}) {
  return (
    <View style={styles.tabBody}>
      <View style={styles.metaStrip}>
        <View style={styles.metaPill}>
          <Text style={styles.metaLabel}>VERSION</Text>
          <Text style={styles.metaValue}>v{doc.version}</Text>
        </View>
        <View style={styles.metaDivider} />
        <View style={styles.metaPill}>
          <Text style={styles.metaLabel}>EFFECTIVE</Text>
          <Text style={styles.metaValue}>{formatDocDate(doc.effectiveDate)}</Text>
        </View>
        <View style={styles.metaDivider} />
        <View style={styles.metaPill}>
          <Text style={styles.metaLabel}>READ TIME</Text>
          <Text style={styles.metaValue}>{doc.readMinutes} min</Text>
        </View>
      </View>

      <View style={styles.summaryCard}>
        <View style={styles.summaryHead}>
          <Sparkles color="#047857" size={14} strokeWidth={2.4} />
          <Text style={styles.summaryTitle}>{keyTakeawaysLabel}</Text>
        </View>
        {doc.summary.map((point, idx) => (
          <View key={idx} style={styles.summaryRow}>
            <CheckCircle2 color="#059669" size={14} strokeWidth={2.3} />
            <Text style={styles.summaryText}>{point}</Text>
          </View>
        ))}
      </View>

      <View style={styles.accordionCard}>
        {doc.sections.map((section, idx) => {
          const expanded = openId === section.id;
          return (
            <View
              key={section.id}
              style={[styles.accordionItem, idx < doc.sections.length - 1 && styles.rowBorder]}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded }}
                onPress={() => onToggle(section.id)}
                style={styles.accordionHeader}
              >
                <Text style={styles.accordionTitle}>{section.title}</Text>
                {expanded ? (
                  <ChevronUp color={p.onSurfaceVariant} size={18} />
                ) : (
                  <ChevronDown color={p.outline} size={18} />
                )}
              </Pressable>
              {expanded ? <Text style={styles.accordionBody}>{section.body}</Text> : null}
            </View>
          );
        })}
      </View>

      {footerAction}
    </View>
  );
}

export default function AppInfoScreen() {
  const params = useLocalSearchParams<{ tab?: string }>();
  const { lang } = useI18n();
  const ui = getInfoUiLabels(lang);
  const [activeTab, setActiveTab] = useState<InfoTabKey>(() => normalizeInfoTab(params.tab));
  const [faqCategory, setFaqCategory] = useState<'all' | AppInfoFaqItem['category']>('all');
  const [search, setSearch] = useState('');
  const [openFaqId, setOpenFaqId] = useState<string | null>('faq-1');
  const [openTermId, setOpenTermId] = useState<string | null>('t-account');
  const [openPrivacyId, setOpenPrivacyId] = useState<string | null>('p-data');

  useEffect(() => {
    if (params.tab) setActiveTab(normalizeInfoTab(params.tab));
  }, [params.tab]);

  const query = useAppInfoQuery();
  const info = getLocalizedAppInfo(query.data?.info ?? FALLBACK_APP_INFO, lang);
  const isLiveSynced = query.data?.isLiveSynced ?? false;
  const appVersion = Constants.expoConfig?.version ?? '1.0.0';

  const filteredFaqs = useMemo(() => {
    const term = search.trim().toLowerCase();
    return info.faq.items.filter((item) => {
      if (faqCategory !== 'all' && item.category !== faqCategory) return false;
      if (!term) return true;
      return (
        item.question.toLowerCase().includes(term) ||
        item.answer.toLowerCase().includes(term) ||
        item.category.toLowerCase().includes(term)
      );
    });
  }, [info.faq.items, faqCategory, search]);

  const switchTab = (next: InfoTabKey) => {
    if (next === activeTab) return;
    void Haptics.selectionAsync();
    setActiveTab(next);
  };

  const heroMeta =
    activeTab === 'faq'
      ? { Icon: HelpCircle, title: ui.faqTitle, sub: `${info.faq.items.length} topics` }
      : activeTab === 'terms'
        ? { Icon: FileText, title: ui.termsTitle, sub: `v${info.terms.version}` }
        : activeTab === 'privacy'
          ? { Icon: Shield, title: ui.privacyTitle, sub: `v${info.privacy.version}` }
          : { Icon: Info, title: ui.aboutTitle, sub: `App v${appVersion}` };

  const HeroIcon = heroMeta.Icon;

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <View style={styles.topBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go back"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/profile'))}
          style={styles.iconBtn}
        >
          <ArrowLeft color={p.onSurface} size={20} strokeWidth={2.3} />
        </Pressable>
        <View style={styles.topCopy}>
          <Text style={styles.topTitle}>{ui.pageTitle}</Text>
          <Text style={styles.topSub}>{ui.pageSub}</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Sync with server"
          onPress={() => {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            void query.refetch();
          }}
          style={styles.iconBtn}
        >
          <RefreshCw color={query.isRefetching ? p.primary : p.onSurfaceVariant} size={17} />
        </Pressable>
      </View>

      <View style={styles.heroWrap}>
        <View style={styles.heroCard}>
          <View style={styles.heroRow}>
            <View style={styles.heroIconWrap}>
              <HeroIcon color="#9FFDD3" size={18} strokeWidth={2.3} />
            </View>
            <View style={styles.heroCopy}>
              <Text style={styles.heroTitle}>{heroMeta.title}</Text>
              <Text style={styles.heroSub}>{heroMeta.sub}</Text>
            </View>
            <View style={[styles.syncBadge, isLiveSynced ? styles.syncLive : styles.syncCache]}>
              <View style={[styles.syncDot, isLiveSynced ? styles.dotLive : styles.dotCache]} />
              <Text style={styles.syncText}>{isLiveSynced ? ui.synced : ui.cached}</Text>
            </View>
          </View>

          <View style={styles.tabRail}>
            {TABS.map((tab) => {
              const selected = activeTab === tab.key;
              return (
                <Pressable
                  key={tab.key}
                  accessibilityRole="tab"
                  accessibilityState={{ selected }}
                  onPress={() => switchTab(tab.key)}
                  style={[styles.tabBtn, selected && styles.tabBtnActive]}
                >
                  <Text style={[styles.tabText, selected && styles.tabTextActive]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.78}>{ui.tabs[tab.key]}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={query.isRefetching}
            onRefresh={() => void query.refetch()}
            tintColor={p.primary}
          />
        }
      >
        {query.isLoading ? (
          <ShimmerProvider>
            <View style={styles.skeletonStack}>
              <CardSkeleton lines={2} />
              <CardSkeleton lines={3} />
              <CardSkeleton lines={3} />
            </View>
          </ShimmerProvider>
        ) : activeTab === 'faq' ? (
          <View style={styles.tabBody}>
            <View style={styles.searchWrap}>
              <Search color={p.outline} size={17} />
              <TextInput
                value={search}
                onChangeText={setSearch}
                placeholder="Search rides, refunds, pass, safety..."
                placeholderTextColor={p.outline}
                style={styles.searchInput}
                returnKeyType="search"
              />
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipScroll}
            >
              {info.faq.categories.map((cat) => {
                const selected = faqCategory === cat.id;
                return (
                  <Pressable
                    key={cat.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setFaqCategory(cat.id);
                    }}
                    style={[styles.chip, selected && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, selected && styles.chipTextActive]}>
                      {cat.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {filteredFaqs.length === 0 ? (
              <View style={styles.emptyCard}>
                <Text style={styles.emptyTitle}>No matching answers</Text>
                <Text style={styles.emptySub}>Try another keyword or reach out to live support.</Text>
              </View>
            ) : (
              <View style={styles.accordionCard}>
                {filteredFaqs.map((item, idx) => {
                  const expanded = openFaqId === item.id;
                  return (
                    <View
                      key={item.id}
                      style={[
                        styles.accordionItem,
                        idx < filteredFaqs.length - 1 && styles.rowBorder,
                      ]}
                    >
                      <Pressable
                        accessibilityRole="button"
                        accessibilityState={{ expanded }}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          setOpenFaqId(expanded ? null : item.id);
                        }}
                        style={styles.accordionHeader}
                      >
                        <View style={styles.faqTitleWrap}>
                          <Text style={styles.faqCatBadge}>{item.category.toUpperCase()}</Text>
                          <Text style={styles.accordionTitle}>{item.question}</Text>
                        </View>
                        {expanded ? (
                          <ChevronUp color={p.onSurfaceVariant} size={18} />
                        ) : (
                          <ChevronDown color={p.outline} size={18} />
                        )}
                      </Pressable>
                      {expanded ? <Text style={styles.accordionBody}>{item.answer}</Text> : null}
                    </View>
                  );
                })}
              </View>
            )}

            <Pressable
              accessibilityRole="button"
              onPress={() => router.push('/support')}
              style={styles.ctaCard}
            >
              <View style={styles.ctaIcon}>
                <LifeBuoy color="#9FFDD3" size={18} />
              </View>
              <View style={styles.ctaCopy}>
                <Text style={styles.ctaTitle}>Still need help?</Text>
                <Text style={styles.ctaSub}>Raise a ticket or call {info.support.phoneDisplay}</Text>
              </View>
              <ChevronDown
                color="#9FFDD3"
                size={18}
                style={{ transform: [{ rotate: '-90deg' }] }}
              />
            </Pressable>
          </View>
        ) : activeTab === 'terms' ? (
          <DocumentTabView
            doc={info.terms}
            keyTakeawaysLabel={ui.keyTakeaways}
            openId={openTermId}
            onToggle={(id) => {
              void Haptics.selectionAsync();
              setOpenTermId(openTermId === id ? null : id);
            }}
            footerAction={
              <Pressable
                accessibilityRole="button"
                onPress={() => switchTab('privacy')}
                style={styles.linkStrip}
              >
                <Shield color={p.primary} size={16} />
                <Text style={styles.linkStripText}>Read Privacy Policy</Text>
              </Pressable>
            }
          />
        ) : activeTab === 'privacy' ? (
          <DocumentTabView
            doc={info.privacy}
            keyTakeawaysLabel={ui.keyTakeaways}
            openId={openPrivacyId}
            onToggle={(id) => {
              void Haptics.selectionAsync();
              setOpenPrivacyId(openPrivacyId === id ? null : id);
            }}
            footerAction={
              <View style={styles.dualBtnRow}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => router.push('/settings/safety')}
                  style={[styles.linkStrip, styles.flex]}
                >
                  <Shield color={p.primary} size={16} />
                  <Text style={styles.linkStripText}>Safety Settings</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => router.push('/support')}
                  style={[styles.linkStrip, styles.flex]}
                >
                  <LifeBuoy color={p.primary} size={16} />
                  <Text style={styles.linkStripText}>Data Request</Text>
                </Pressable>
              </View>
            }
          />
        ) : (
          <View style={styles.tabBody}>
            <View style={styles.aboutHero}>
              <Text style={styles.aboutBrand}>{info.about.brandName}</Text>
              <Text style={styles.aboutTagline}>{info.about.tagline}</Text>
              <Text style={styles.aboutDesc}>{info.about.description}</Text>

              <View style={styles.highlightRow}>
                {info.about.highlights.map((item) => (
                  <View key={item.label} style={styles.highlightTile}>
                    <Text style={styles.highlightValue}>{item.value}</Text>
                    <Text style={styles.highlightLabel}>{item.label.toUpperCase()}</Text>
                  </View>
                ))}
              </View>
            </View>

            <View style={styles.accordionCard}>
              <View style={[styles.detailRow, styles.rowBorder]}>
                <Text style={styles.detailLabel}>Company</Text>
                <Text style={styles.detailValue}>{info.about.companyLegalName}</Text>
              </View>
              <View style={[styles.detailRow, styles.rowBorder]}>
                <Text style={styles.detailLabel}>Headquarters</Text>
                <Text style={styles.detailValue}>{info.about.headquarters}</Text>
              </View>
              <View style={[styles.detailRow, styles.rowBorder]}>
                <Text style={styles.detailLabel}>App version</Text>
                <Text style={[styles.detailValue, styles.tabular]}>v{appVersion}</Text>
              </View>
              <View style={styles.detailRow}>
                <Text style={styles.detailLabel}>Policy version</Text>
                <Text style={[styles.detailValue, styles.tabular]}>v{info.version}</Text>
              </View>
            </View>

            <View style={styles.actionGrid}>
              <Pressable
                accessibilityRole="button"
                onPress={() => void Linking.openURL(`tel:${info.support.phone}`)}
                style={styles.contactTile}
              >
                <Phone color={p.primary} size={17} />
                <Text style={styles.contactTitle}>Call Helpline</Text>
                <Text style={styles.contactSub}>{info.support.phoneDisplay}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => void Linking.openURL(`mailto:${info.support.email}`)}
                style={styles.contactTile}
              >
                <Mail color={p.primary} size={17} />
                <Text style={styles.contactTitle}>Email Support</Text>
                <Text style={styles.contactSub} numberOfLines={1}>
                  {info.support.email}
                </Text>
              </Pressable>
            </View>

            <Pressable
              accessibilityRole="button"
              onPress={() => void Linking.openURL(info.about.website).catch(() => undefined)}
              style={styles.linkStrip}
            >
              <Globe color={p.primary} size={16} />
              <Text style={styles.linkStripText}>{info.about.website}</Text>
            </Pressable>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: p.background },
  flex: { flex: 1 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: spacing.pageMargin,
    paddingTop: spacing.xs,
    paddingBottom: spacing.sm,
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: p.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topCopy: { flex: 1 },
  topTitle: { fontFamily: fonts.extrabold, fontSize: 17, color: p.onSurface },
  topSub: { fontFamily: fonts.medium, fontSize: 11.5, color: p.onSurfaceVariant },
  heroWrap: { paddingHorizontal: spacing.pageMargin, paddingBottom: 10 },
  heroCard: {
    backgroundColor: '#051610',
    borderRadius: radii.xl,
    padding: 14,
    gap: 12,
    ...elevation.floating,
  },
  heroRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  heroIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: 'rgba(159,253,211,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroCopy: { flex: 1 },
  heroTitle: { fontFamily: fonts.extrabold, fontSize: 15.5, color: '#FFFFFF' },
  heroSub: { fontFamily: fonts.medium, fontSize: 11.5, color: '#A7F3D0' },
  syncBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radii.full,
  },
  syncLive: { backgroundColor: 'rgba(16,185,129,0.18)' },
  syncCache: { backgroundColor: 'rgba(245,158,11,0.18)' },
  syncDot: { width: 6, height: 6, borderRadius: 3 },
  dotLive: { backgroundColor: '#34D399' },
  dotCache: { backgroundColor: '#FBBF24' },
  syncText: { fontFamily: fonts.bold, fontSize: 9.5, letterSpacing: 0.6, color: '#FFFFFF' },
  tabRail: {
    flexDirection: 'row',
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: radii.full,
    padding: 3,
    gap: 3,
  },
  tabBtn: {
    flex: 1,
    minHeight: 34,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBtnActive: { backgroundColor: '#9FFDD3' },
  tabText: { fontFamily: fonts.bold, fontSize: 12, color: '#D1FAE5' },
  tabTextActive: { color: '#051610' },
  scroll: { paddingHorizontal: spacing.pageMargin, paddingBottom: 40 },
  skeletonStack: { gap: 10 },
  tabBody: { gap: 10 },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    paddingHorizontal: 12,
    minHeight: 44,
  },
  searchInput: {
    flex: 1,
    fontFamily: fonts.medium,
    fontSize: 13,
    color: p.onSurface,
    paddingVertical: 8,
  },
  chipScroll: { gap: 6, paddingVertical: 2 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    backgroundColor: p.surfaceContainerLowest,
  },
  chipActive: { backgroundColor: '#051610', borderColor: '#051610' },
  chipText: { fontFamily: fonts.semibold, fontSize: 12, color: p.onSurfaceVariant },
  chipTextActive: { color: '#9FFDD3' },
  metaStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    paddingVertical: 10,
  },
  metaPill: { flex: 1, alignItems: 'center', gap: 2 },
  metaDivider: { width: 1, height: 22, backgroundColor: p.outlineVariant },
  metaLabel: { fontFamily: fonts.bold, fontSize: 9.5, letterSpacing: 0.6, color: p.outline },
  metaValue: {
    fontFamily: fonts.bold,
    fontSize: 12.5,
    color: p.onSurface,
    fontVariant: ['tabular-nums'],
  },
  summaryCard: {
    backgroundColor: '#ECFDF5',
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    padding: 12,
    gap: 8,
  },
  summaryHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  summaryTitle: { fontFamily: fonts.extrabold, fontSize: 12.5, color: '#065F46' },
  summaryRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  summaryText: {
    flex: 1,
    fontFamily: fonts.medium,
    fontSize: 12.5,
    lineHeight: 18,
    color: '#064E3B',
  },
  accordionCard: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    overflow: 'hidden',
  },
  accordionItem: { paddingHorizontal: 14, paddingVertical: 12 },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: p.outlineVariant },
  accordionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  faqTitleWrap: { flex: 1, gap: 3 },
  faqCatBadge: {
    fontFamily: fonts.bold,
    fontSize: 9.5,
    letterSpacing: 0.6,
    color: p.primary,
  },
  accordionTitle: {
    flex: 1,
    fontFamily: fonts.bold,
    fontSize: 13.5,
    lineHeight: 19,
    color: p.onSurface,
  },
  accordionBody: {
    marginTop: 8,
    fontFamily: fonts.regular,
    fontSize: 12.5,
    lineHeight: 19,
    color: p.onSurfaceVariant,
  },
  emptyCard: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    padding: 20,
    alignItems: 'center',
    gap: 4,
  },
  emptyTitle: { fontFamily: fonts.bold, fontSize: 14, color: p.onSurface },
  emptySub: { fontFamily: fonts.regular, fontSize: 12, color: p.onSurfaceVariant },
  ctaCard: {
    backgroundColor: '#051610',
    borderRadius: radii.xl,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  ctaIcon: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: 'rgba(159,253,211,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaCopy: { flex: 1, gap: 1 },
  ctaTitle: { fontFamily: fonts.extrabold, fontSize: 13.5, color: '#FFFFFF' },
  ctaSub: { fontFamily: fonts.medium, fontSize: 11.5, color: '#A7F3D0' },
  dualBtnRow: { flexDirection: 'row', gap: 8 },
  linkStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    minHeight: 44,
    borderRadius: radii.lg,
    backgroundColor: p.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    paddingHorizontal: 12,
  },
  linkStripText: { fontFamily: fonts.bold, fontSize: 12.5, color: p.primary },
  aboutHero: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    padding: 16,
    gap: 8,
  },
  aboutBrand: { fontFamily: fonts.extrabold, fontSize: 22, color: '#051610' },
  aboutTagline: { fontFamily: fonts.bold, fontSize: 13.5, color: p.primary },
  aboutDesc: {
    fontFamily: fonts.regular,
    fontSize: 12.5,
    lineHeight: 19,
    color: p.onSurfaceVariant,
  },
  highlightRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
  highlightTile: {
    flex: 1,
    backgroundColor: p.surfaceContainerLow,
    borderRadius: radii.md,
    paddingVertical: 10,
    alignItems: 'center',
    gap: 2,
  },
  highlightValue: { fontFamily: fonts.extrabold, fontSize: 12.5, color: p.onSurface },
  highlightLabel: { fontFamily: fonts.bold, fontSize: 9.5, letterSpacing: 0.5, color: p.outline },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 10,
  },
  detailLabel: { fontFamily: fonts.medium, fontSize: 12.5, color: p.onSurfaceVariant },
  detailValue: { fontFamily: fonts.bold, fontSize: 12.5, color: p.onSurface },
  tabular: { fontVariant: ['tabular-nums'] },
  actionGrid: { flexDirection: 'row', gap: 8 },
  contactTile: {
    flex: 1,
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    padding: 14,
    gap: 4,
  },
  contactTitle: { fontFamily: fonts.bold, fontSize: 13, color: p.onSurface },
  contactSub: { fontFamily: fonts.medium, fontSize: 11.5, color: p.onSurfaceVariant },
});
