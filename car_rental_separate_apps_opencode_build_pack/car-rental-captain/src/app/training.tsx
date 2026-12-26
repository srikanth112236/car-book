import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import {
  ArrowLeft,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileText,
  HelpCircle,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Animated, { FadeInDown, FadeInUp, useReducedMotion } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import {
  FAQ_CATEGORIES,
  FAQ_ITEMS,
  GUIDE_MODULES,
  LEGAL_EFFECTIVE_DATE,
  PRIVACY_SECTIONS,
  TERMS_SECTIONS,
  type FaqCategory,
  type TrainingTab,
} from '../components/training/trainingContent';
import {
  getPilotTrainingUi,
  localizePilotFaq,
  localizePilotPrivacy,
  localizePilotTerms,
} from '../components/training/trainingI18n';
import { useCaptainI18n } from '../lib/language';
import { StatusPill } from '../components/ui/Primitives';
import { ASSETS_3D } from '../constants/assets3d';
import { captainTheme, colors, elevation, fonts, radii, spacing } from '../theme/tokens';

const p = colors.light;

const TABS: { id: TrainingTab; label: string }[] = [
  { id: 'guides', label: 'Guides' },
  { id: 'faq', label: 'FAQ' },
  { id: 'terms', label: 'Terms' },
  { id: 'privacy', label: 'Privacy' },
];

function parseTab(raw?: string): TrainingTab {
  if (raw === 'faq' || raw === 'terms' || raw === 'privacy') return raw;
  return 'guides';
}

export default function CaptainTrainingHubScreen() {
  const params = useLocalSearchParams<{ tab?: string }>();
  const reduceMotion = useReducedMotion();
  const { lang } = useCaptainI18n();
  const ui = getPilotTrainingUi(lang);
  const localizedTerms = useMemo(() => localizePilotTerms(TERMS_SECTIONS, lang), [lang]);
  const localizedPrivacy = useMemo(() => localizePilotPrivacy(PRIVACY_SECTIONS, lang), [lang]);
  const localizedFaq = useMemo(() => localizePilotFaq(FAQ_ITEMS, lang), [lang]);

  const [tab, setTab] = useState<TrainingTab>(() => parseTab(params.tab));
  const [completedIds, setCompletedIds] = useState<Record<string, boolean>>({});
  const [openGuideId, setOpenGuideId] = useState<string>(GUIDE_MODULES[0].id);
  const [openFaqId, setOpenFaqId] = useState<string | null>(FAQ_ITEMS[0].id);
  const [faqCategory, setFaqCategory] = useState<FaqCategory>('All');
  const [faqQuery, setFaqQuery] = useState('');

  const completedCount = useMemo(
    () => GUIDE_MODULES.filter((m) => completedIds[m.id]).length,
    [completedIds],
  );
  const progressPct = Math.round((completedCount / GUIDE_MODULES.length) * 100);

  const filteredFaqs = useMemo(() => {
    const q = faqQuery.trim().toLowerCase();
    return localizedFaq.filter((item) => {
      if (faqCategory !== 'All' && item.category !== faqCategory) return false;
      if (!q) return true;
      return item.q.toLowerCase().includes(q) || item.a.toLowerCase().includes(q);
    });
  }, [faqCategory, faqQuery, localizedFaq]);

  const toggleGuideDone = (id: string) => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    setCompletedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const heroMeta =
    tab === 'guides'
      ? {
          badge: 'KWIQDO ACADEMY',
          title: ui.heroTitles.guides,
          sub: `${completedCount}/${GUIDE_MODULES.length} · ${ui.heroSubs.guides}`,
        }
      : tab === 'faq'
        ? {
            badge: 'HELP CENTER',
            title: ui.heroTitles.faq,
            sub: `${localizedFaq.length} · ${ui.heroSubs.faq}`,
          }
        : tab === 'terms'
          ? {
              badge: `TERMS · ${LEGAL_EFFECTIVE_DATE.toUpperCase()}`,
              title: ui.heroTitles.terms,
              sub: ui.heroSubs.terms,
            }
          : {
              badge: `PRIVACY · ${LEGAL_EFFECTIVE_DATE.toUpperCase()}`,
              title: ui.heroTitles.privacy,
              sub: ui.heroSubs.privacy,
            };

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <View style={styles.topBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/profile'))}
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <ArrowLeft color={p.onSurface} size={20} strokeWidth={2.3} />
        </Pressable>
        <View style={styles.topCopy}>
          <Text style={styles.topTitle}>{ui.pageTitle}</Text>
          <Text style={styles.topSub} numberOfLines={1}>
            {ui.pageSub}
          </Text>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* Obsidian-Emerald Hero */}
        <Animated.View
          entering={reduceMotion ? undefined : FadeInDown.duration(240)}
          style={styles.heroCard}
        >
          <View pointerEvents="none" style={styles.glowBg}>
            <Svg width="100%" height="100%">
              <Defs>
                <RadialGradient id="trainGlow" cx="88%" cy="18%" rx="68%" ry="76%">
                  <Stop offset="0" stopColor="#10B981" stopOpacity="0.32" />
                  <Stop offset="1" stopColor={captainTheme.obsidian} stopOpacity="0" />
                </RadialGradient>
                <LinearGradient id="trainSheen" x1="0" y1="0" x2="1" y2="1">
                  <Stop offset="0" stopColor="#FFFFFF" stopOpacity="0.1" />
                  <Stop offset="0.4" stopColor="#FFFFFF" stopOpacity="0.01" />
                  <Stop offset="1" stopColor="#000000" stopOpacity="0.2" />
                </LinearGradient>
              </Defs>
              <Rect x="0" y="0" width="100%" height="100%" fill="url(#trainGlow)" />
              <Rect x="0" y="0" width="100%" height="100%" fill="url(#trainSheen)" />
            </Svg>
          </View>

          <View style={styles.heroRow}>
            <View style={styles.heroCopy}>
              <View style={styles.badge}>
                {tab === 'guides' ? (
                  <BookOpen color={captainTheme.goldAccent} size={11} strokeWidth={2.5} />
                ) : tab === 'faq' ? (
                  <HelpCircle color={captainTheme.goldAccent} size={11} strokeWidth={2.5} />
                ) : tab === 'terms' ? (
                  <FileText color={captainTheme.goldAccent} size={11} strokeWidth={2.5} />
                ) : (
                  <ShieldCheck color={captainTheme.goldAccent} size={11} strokeWidth={2.5} />
                )}
                <Text style={styles.badgeText}>{heroMeta.badge}</Text>
              </View>
              <Text style={styles.heroTitle}>{heroMeta.title}</Text>
              <Text style={styles.heroSub}>{heroMeta.sub}</Text>
            </View>
            <View style={styles.artWrap}>
              <Image
                source={
                  tab === 'privacy'
                    ? ASSETS_3D.mascot.shieldOk
                    : ASSETS_3D.utility.trainingCap
                }
                style={styles.artImg}
                contentFit="cover"
                cachePolicy="memory-disk"
              />
              <View pointerEvents="none" style={styles.artRim} />
            </View>
          </View>

          {tab === 'guides' ? (
            <View style={styles.progressWrap}>
              <View style={styles.progressTrack}>
                <View style={[styles.progressFill, { width: `${progressPct}%` }]} />
              </View>
              <Text style={styles.progressPct}>{progressPct}%</Text>
            </View>
          ) : null}
        </Animated.View>

        {/* Recessed 4-Tab Switcher */}
        <View style={styles.segment} accessibilityRole="tablist">
          {TABS.map((item) => {
            const active = tab === item.id;
            return (
              <Pressable
                key={item.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  setTab(item.id);
                }}
                style={({ pressed }) => [
                  styles.segItem,
                  active && styles.segItemActive,
                  pressed && !active && styles.segPressed,
                ]}
              >
                <Text style={[styles.segText, active && styles.segTextActive]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.78}>{ui.tabs[item.id]}</Text>
              </Pressable>
            );
          })}
        </View>

        {/* Guides Tab */}
        {tab === 'guides' ? (
          <Animated.View
            entering={reduceMotion ? undefined : FadeInUp.duration(200)}
            style={styles.sectionStack}
          >
            {GUIDE_MODULES.map((mod, idx) => {
              const isOpen = openGuideId === mod.id;
              const isDone = Boolean(completedIds[mod.id]);
              return (
                <View key={mod.id} style={[styles.card, isDone && styles.cardDone]}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ expanded: isOpen }}
                    onPress={() => {
                      void Haptics.selectionAsync().catch(() => undefined);
                      setOpenGuideId(isOpen ? '' : mod.id);
                    }}
                    style={styles.cardHeader}
                  >
                    <View style={[styles.numBadge, isDone && styles.numBadgeDone]}>
                      {isDone ? (
                        <Check color="#FFFFFF" size={14} strokeWidth={3} />
                      ) : (
                        <Text style={styles.numText}>{idx + 1}</Text>
                      )}
                    </View>
                    <View style={styles.cardTitleCol}>
                      <Text style={styles.cardTitle}>{mod.title}</Text>
                      <Text style={styles.cardMeta}>
                        {mod.category} · {mod.duration}
                        {isDone ? ' · Completed' : ''}
                      </Text>
                    </View>
                    {isOpen ? (
                      <ChevronUp color={p.onSurfaceVariant} size={18} />
                    ) : (
                      <ChevronDown color={p.onSurfaceVariant} size={18} />
                    )}
                  </Pressable>

                  {isOpen ? (
                    <View style={styles.cardBodyWrap}>
                      <Text style={styles.bodyText}>{mod.summary}</Text>
                      <View style={styles.stepsBox}>
                        {mod.steps.map((step, sIdx) => (
                          <View key={step} style={styles.stepRow}>
                            <View style={styles.stepDot}>
                              <Text style={styles.stepDotText}>{sIdx + 1}</Text>
                            </View>
                            <Text style={styles.stepText}>{step}</Text>
                          </View>
                        ))}
                      </View>
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => toggleGuideDone(mod.id)}
                        style={({ pressed }) => [
                          styles.doneBtn,
                          isDone && styles.doneBtnActive,
                          pressed && styles.pressed,
                        ]}
                      >
                        <CheckCircle2
                          color={isDone ? '#065F46' : '#FFFFFF'}
                          size={16}
                          strokeWidth={2.5}
                        />
                        <Text style={[styles.doneBtnText, isDone && styles.doneBtnTextActive]}>
                          {isDone ? 'Completed' : 'Mark Module Complete'}
                        </Text>
                      </Pressable>
                    </View>
                  ) : null}
                </View>
              );
            })}
          </Animated.View>
        ) : null}

        {/* FAQ Tab */}
        {tab === 'faq' ? (
          <Animated.View
            entering={reduceMotion ? undefined : FadeInUp.duration(200)}
            style={styles.sectionStack}
          >
            <View style={styles.searchBox}>
              <Search color={p.onSurfaceVariant} size={16} strokeWidth={2.2} />
              <TextInput
                value={faqQuery}
                onChangeText={setFaqQuery}
                placeholder="Search slabs, payouts, free day, KYC…"
                placeholderTextColor={p.outline}
                style={styles.searchInput}
                returnKeyType="search"
              />
              {faqQuery.length > 0 ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Clear search"
                  onPress={() => setFaqQuery('')}
                >
                  <X color={p.onSurfaceVariant} size={16} />
                </Pressable>
              ) : null}
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipRow}
            >
              {FAQ_CATEGORIES.map((cat) => {
                const active = faqCategory === cat;
                return (
                  <Pressable
                    key={cat}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => {
                      void Haptics.selectionAsync().catch(() => undefined);
                      setFaqCategory(cat);
                    }}
                    style={[styles.catChip, active && styles.catChipActive]}
                  >
                    <Text style={[styles.catChipText, active && styles.catChipTextActive]}>
                      {cat}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <View style={styles.groupCard}>
              {filteredFaqs.length === 0 ? (
                <View style={styles.emptyBox}>
                  <Text style={styles.emptyTitle}>No matching questions</Text>
                  <Text style={styles.bodyText}>Try another keyword or clear your filter.</Text>
                </View>
              ) : (
                filteredFaqs.map((item, idx) => {
                  const isOpen = openFaqId === item.id;
                  return (
                    <View
                      key={item.id}
                      style={idx < filteredFaqs.length - 1 ? styles.rowBorder : undefined}
                    >
                      <Pressable
                        accessibilityRole="button"
                        accessibilityState={{ expanded: isOpen }}
                        onPress={() => {
                          void Haptics.selectionAsync().catch(() => undefined);
                          setOpenFaqId(isOpen ? null : item.id);
                        }}
                        style={styles.faqRow}
                      >
                        <View style={styles.faqTitleCol}>
                          <StatusPill label={item.category.toUpperCase()} tone="neutral" />
                          <Text style={styles.faqQ}>{item.q}</Text>
                        </View>
                        {isOpen ? (
                          <ChevronUp color={p.onSurfaceVariant} size={18} />
                        ) : (
                          <ChevronDown color={p.onSurfaceVariant} size={18} />
                        )}
                      </Pressable>
                      {isOpen ? <Text style={styles.faqA}>{item.a}</Text> : null}
                    </View>
                  );
                })
              )}
            </View>
          </Animated.View>
        ) : null}

        {/* Terms Tab */}
        {tab === 'terms' ? (
          <Animated.View
            entering={reduceMotion ? undefined : FadeInUp.duration(200)}
            style={styles.groupCard}
          >
            <View style={styles.panelHead}>
              <Text style={styles.panelHeadText}>PARTNER TERMS &amp; CONDITIONS</Text>
              <Text style={styles.panelMeta}>{LEGAL_EFFECTIVE_DATE}</Text>
            </View>
            {localizedTerms.map((sec, idx) => (
              <View
                key={sec.id}
                style={[styles.legalRow, idx < localizedTerms.length - 1 && styles.rowBorder]}
              >
                <View style={styles.legalHead}>
                  <Text style={styles.legalNum}>{sec.num}</Text>
                  <Text style={styles.legalTitle}>{sec.title}</Text>
                </View>
                <Text style={styles.bodyText}>{sec.body}</Text>
                {sec.bullets ? (
                  <View style={styles.bulletList}>
                    {sec.bullets.map((b) => (
                      <View key={b} style={styles.bulletRow}>
                        <View style={styles.bulletDot} />
                        <Text style={styles.bulletText}>{b}</Text>
                      </View>
                    ))}
                  </View>
                ) : null}
              </View>
            ))}
          </Animated.View>
        ) : null}

        {/* Privacy Tab */}
        {tab === 'privacy' ? (
          <Animated.View
            entering={reduceMotion ? undefined : FadeInUp.duration(200)}
            style={styles.sectionStack}
          >
            <View style={styles.groupCard}>
              <View style={styles.panelHead}>
                <Text style={styles.panelHeadText}>PRIVACY POLICY</Text>
                <Text style={styles.panelMeta}>{LEGAL_EFFECTIVE_DATE}</Text>
              </View>
              {localizedPrivacy.map((sec, idx) => (
                <View
                  key={sec.id}
                  style={[styles.legalRow, idx < localizedPrivacy.length - 1 && styles.rowBorder]}
                >
                  <View style={styles.legalHead}>
                    <Text style={styles.legalNum}>{sec.num}</Text>
                    <Text style={styles.legalTitle}>{sec.title}</Text>
                  </View>
                  <Text style={styles.bodyText}>{sec.body}</Text>
                  {sec.bullets ? (
                    <View style={styles.bulletList}>
                      {sec.bullets.map((b) => (
                        <View key={b} style={styles.bulletRow}>
                          <View style={styles.bulletDot} />
                          <Text style={styles.bulletText}>{b}</Text>
                        </View>
                      ))}
                    </View>
                  ) : null}
                </View>
              ))}
            </View>

            <Pressable
              accessibilityRole="button"
              onPress={() => router.push('/settings/privacy')}
              style={({ pressed }) => [styles.actionPill, pressed && styles.pressed]}
            >
              <ShieldCheck color={p.primary} size={16} strokeWidth={2.4} />
              <Text style={styles.actionPillText}>Open Privacy &amp; Data Controls</Text>
            </Pressable>
          </Animated.View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: p.background },
  topBar: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: spacing.pageMargin,
    paddingVertical: spacing.sm,
  },
  backBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topCopy: { flex: 1 },
  topTitle: { fontFamily: fonts.extrabold, color: p.onSurface, fontSize: 18 },
  topSub: { fontFamily: fonts.medium, color: p.onSurfaceVariant, fontSize: 12 },
  scroll: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    paddingHorizontal: spacing.pageMargin,
    paddingBottom: 48,
    gap: 12,
  },
  heroCard: {
    backgroundColor: captainTheme.obsidian,
    borderRadius: radii.xl,
    padding: 18,
    gap: 13,
    borderWidth: 1,
    borderColor: captainTheme.obsidianBorderSubtle,
    overflow: 'hidden',
    ...elevation.floating,
  },
  glowBg: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  heroRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  heroCopy: { flex: 1, gap: 4 },
  badge: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(252, 211, 77, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(252, 211, 77, 0.35)',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: radii.full,
  },
  badgeText: {
    fontFamily: fonts.extrabold,
    color: captainTheme.goldAccent,
    fontSize: 9.5,
    letterSpacing: 0.7,
  },
  heroTitle: { fontFamily: fonts.extrabold, color: '#FFFFFF', fontSize: 21 },
  heroSub: {
    fontFamily: fonts.medium,
    color: captainTheme.emeraldMist,
    fontSize: 12.5,
    lineHeight: 17,
  },
  artWrap: {
    width: 58,
    height: 58,
    borderRadius: 17,
    overflow: 'hidden',
    backgroundColor: captainTheme.obsidianSurface,
  },
  artImg: { width: '100%', height: '100%' },
  artRim: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 17,
    borderWidth: 1.2,
    borderColor: 'rgba(167, 243, 208, 0.34)',
  },
  progressWrap: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  progressTrack: {
    flex: 1,
    height: 7,
    borderRadius: 4,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    overflow: 'hidden',
  },
  progressFill: { height: '100%', borderRadius: 4, backgroundColor: '#10B981' },
  progressPct: {
    fontFamily: fonts.extrabold,
    color: '#6EE7B7',
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  segment: {
    flexDirection: 'row',
    backgroundColor: captainTheme.segmentTrack,
    borderRadius: radii.full,
    padding: 3,
    gap: 3,
  },
  segItem: {
    flex: 1,
    minHeight: 36,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segPressed: { backgroundColor: 'rgba(255, 255, 255, 0.5)' },
  segItemActive: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
  },
  segText: { fontFamily: fonts.semibold, fontSize: 12, color: p.onSurfaceVariant },
  segTextActive: { fontFamily: fonts.bold, color: captainTheme.obsidian },
  sectionStack: { gap: 10 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    overflow: 'hidden',
  },
  cardDone: { borderColor: '#6EE7B7', backgroundColor: '#F6FEF9' },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  numBadge: {
    width: 30,
    height: 30,
    borderRadius: 10,
    backgroundColor: captainTheme.surfaceMuted,
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    alignItems: 'center',
    justifyContent: 'center',
  },
  numBadgeDone: { backgroundColor: '#059669', borderColor: '#059669' },
  numText: { fontFamily: fonts.extrabold, color: p.primary, fontSize: 12.5 },
  cardTitleCol: { flex: 1, gap: 1 },
  cardTitle: { fontFamily: fonts.bold, color: p.onBackground, fontSize: 14.5 },
  cardMeta: { fontFamily: fonts.medium, color: p.onSurfaceVariant, fontSize: 11.5 },
  cardBodyWrap: {
    paddingHorizontal: 14,
    paddingBottom: 14,
    gap: 10,
    borderTopWidth: 1,
    borderTopColor: captainTheme.dividerLight,
    paddingTop: 11,
  },
  bodyText: {
    fontFamily: fonts.medium,
    color: p.onSurfaceVariant,
    fontSize: 12.5,
    lineHeight: 18,
  },
  stepsBox: {
    backgroundColor: captainTheme.surfaceMuted,
    borderRadius: radii.md,
    padding: 11,
    gap: 8,
  },
  stepRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  stepDot: {
    width: 19,
    height: 19,
    borderRadius: 9.5,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  stepDotText: { fontFamily: fonts.bold, color: p.primary, fontSize: 10 },
  stepText: { flex: 1, fontFamily: fonts.semibold, color: p.onSurface, fontSize: 12.5, lineHeight: 17.5 },
  doneBtn: {
    minHeight: 42,
    borderRadius: radii.full,
    backgroundColor: captainTheme.obsidian,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  doneBtnActive: {
    backgroundColor: '#D1FAE5',
    borderWidth: 1,
    borderColor: '#6EE7B7',
  },
  doneBtnText: { fontFamily: fonts.bold, color: '#FFFFFF', fontSize: 13 },
  doneBtnTextActive: { color: '#065F46' },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    borderRadius: radii.full,
    paddingHorizontal: 14,
    minHeight: 44,
  },
  searchInput: {
    flex: 1,
    fontFamily: fonts.medium,
    color: p.onBackground,
    fontSize: 13,
    paddingVertical: 8,
  },
  chipRow: { gap: 7, paddingVertical: 2 },
  catChip: {
    minHeight: 32,
    paddingHorizontal: 13,
    borderRadius: radii.full,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    alignItems: 'center',
    justifyContent: 'center',
  },
  catChipActive: { backgroundColor: captainTheme.obsidian, borderColor: captainTheme.obsidian },
  catChipText: { fontFamily: fonts.semibold, color: p.onSurfaceVariant, fontSize: 12 },
  catChipTextActive: { color: '#FFFFFF' },
  groupCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: captainTheme.borderHairline,
    overflow: 'hidden',
  },
  panelHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: captainTheme.surfaceMuted,
    borderBottomWidth: 1,
    borderBottomColor: '#E1EAE3',
  },
  panelHeadText: {
    fontFamily: fonts.bold,
    color: p.primary,
    fontSize: 10.5,
    letterSpacing: 0.7,
  },
  panelMeta: { fontFamily: fonts.semibold, color: p.onSurfaceVariant, fontSize: 11 },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: captainTheme.dividerLight },
  faqRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  faqTitleCol: { flex: 1, alignItems: 'flex-start', gap: 5 },
  faqQ: { fontFamily: fonts.bold, color: p.onBackground, fontSize: 13.5, lineHeight: 18.5 },
  faqA: {
    fontFamily: fonts.medium,
    color: p.onSurfaceVariant,
    fontSize: 12.5,
    lineHeight: 18.5,
    paddingHorizontal: 14,
    paddingBottom: 14,
  },
  emptyBox: { padding: 20, alignItems: 'center', gap: 4 },
  emptyTitle: { fontFamily: fonts.bold, color: p.onBackground, fontSize: 14 },
  legalRow: { paddingHorizontal: 14, paddingVertical: 13, gap: 6 },
  legalHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  legalNum: {
    fontFamily: fonts.extrabold,
    color: p.primary,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  legalTitle: { flex: 1, fontFamily: fonts.bold, color: p.onBackground, fontSize: 14 },
  bulletList: { gap: 5, marginTop: 2 },
  bulletRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  bulletDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: '#10B981',
    marginTop: 7,
  },
  bulletText: {
    flex: 1,
    fontFamily: fonts.medium,
    color: p.onSurface,
    fontSize: 12.5,
    lineHeight: 17.5,
  },
  actionPill: {
    minHeight: 46,
    borderRadius: radii.full,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingHorizontal: 16,
  },
  actionPillText: { fontFamily: fonts.bold, color: p.primary, fontSize: 13.5 },
  pressed: { opacity: 0.8, transform: [{ scale: 0.98 }] },
});
