import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Compass,
  Gift,
  Layers,
  RotateCcw,
  RotateCw,
} from 'lucide-react-native';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  DEFAULT_HOME_DISPLAY_PREFS,
  DEFAULT_SECTION_ORDER,
  isSectionEnabled,
  moveSection,
  saveHomeDisplayPrefs,
  useHomeDisplayPrefs,
  withSectionEnabled,
  type HomeSectionKey,
} from '../../lib/homeDisplayPrefs';
import { colors, fonts, radii, spacing } from '../../theme/tokens';

const p = colors.light;
const OBSIDIAN = '#062318';

const SECTION_META: Record<
  HomeSectionKey,
  { title: string; sub: string; Icon: typeof RotateCcw }
> = {
  promo_banners: {
    title: 'Featured 3D banners',
    sub: 'Full-width 200px Pass, Parcel, Safety & Refer slides',
    Icon: Layers,
  },
  rebook: {
    title: 'Repeat last ride',
    sub: '1-tap rebook and return trip shortcut',
    Icon: RotateCcw,
  },
  savings: {
    title: 'Your savings & Pass',
    sub: 'Monthly discounts, stamps & Kwiqdo Pass bar',
    Icon: Gift,
  },
  explore: {
    title: 'Explore cities carousel',
    sub: 'Skyline banner & nearby popular spots',
    Icon: Compass,
  },
};

/**
 * Compact visual mini-preview of each Home section so customers see the
 * exact design before enabling/disabling or reordering.
 */
function SectionMiniPreview({ sectionKey, enabled }: { sectionKey: HomeSectionKey; enabled: boolean }) {
  return (
    <View style={[styles.miniWrap, !enabled && styles.miniDisabled]}>
      {sectionKey === 'promo_banners' ? (
        <View style={styles.miniBanner}>
          <View style={styles.miniBannerText}>
            <View style={[styles.miniBar, { width: 34, backgroundColor: '#34D399' }]} />
            <View style={[styles.miniBar, { width: 92, height: 6, backgroundColor: '#FFFFFF' }]} />
            <View style={[styles.miniBar, { width: 58, backgroundColor: 'rgba(255,255,255,0.45)' }]} />
          </View>
          <View style={styles.miniBannerCircle} />
        </View>
      ) : null}

      {sectionKey === 'rebook' ? (
        <View style={styles.miniRebook}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <View style={[styles.miniBar, { width: 90, backgroundColor: '#0F172A' }]} />
            <View style={[styles.miniBar, { width: 32, height: 6, backgroundColor: OBSIDIAN }]} />
          </View>
          <View style={{ flexDirection: 'row', gap: 6 }}>
            <View style={[styles.miniPill, { flex: 1.4, backgroundColor: OBSIDIAN }]} />
            <View style={[styles.miniPill, { flex: 1, backgroundColor: '#E2E8F0' }]} />
          </View>
        </View>
      ) : null}

      {sectionKey === 'savings' ? (
        <View style={styles.miniSavings}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <View style={[styles.miniBar, { width: 54, height: 7, backgroundColor: OBSIDIAN }]} />
            <View style={[styles.miniBar, { width: 40, backgroundColor: '#10B981' }]} />
          </View>
          <View style={styles.miniTrack}>
            <View style={styles.miniFill} />
          </View>
          <View style={[styles.miniBar, { width: '100%', height: 10, borderRadius: 4, backgroundColor: OBSIDIAN }]} />
        </View>
      ) : null}

      {sectionKey === 'explore' ? (
        <View style={styles.miniExplore}>
          <View style={styles.miniSkyline} />
          <View style={{ flexDirection: 'row', gap: 6 }}>
            <View style={[styles.miniPlaceCard, { backgroundColor: '#062318' }]} />
            <View style={[styles.miniPlaceCard, { backgroundColor: '#0B253A' }]} />
            <View style={[styles.miniPlaceCard, { backgroundColor: '#1E1B3A', flex: 0.6 }]} />
          </View>
        </View>
      ) : null}
    </View>
  );
}

export default function HomeLayoutSettingsScreen() {
  const prefs = useHomeDisplayPrefs();

  const toggle = (key: HomeSectionKey, value: boolean) => {
    void Haptics.selectionAsync().catch(() => undefined);
    void saveHomeDisplayPrefs(withSectionEnabled(prefs, key, value));
  };

  const reorder = (key: HomeSectionKey, direction: -1 | 1) => {
    void Haptics.selectionAsync().catch(() => undefined);
    const nextOrder = moveSection(prefs.order, key, direction);
    void saveHomeDisplayPrefs({ ...prefs, order: nextOrder });
  };

  const handleReset = () => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    void saveHomeDisplayPrefs({
      ...DEFAULT_HOME_DISPLAY_PREFS,
      order: [...DEFAULT_SECTION_ORDER],
    });
  };

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to profile"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/profile'))}
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <ArrowLeft color={OBSIDIAN} size={20} strokeWidth={2.4} />
        </Pressable>
        <View style={styles.headerCopy}>
          <Text style={styles.title}>Home screen layout</Text>
          <Text style={styles.sub}>Preview, enable &amp; reorder your dashboard</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Reset default home layout"
          onPress={handleReset}
          style={({ pressed }) => [styles.resetBtn, pressed && styles.pressed]}
        >
          <RotateCw color={p.primary} size={14} strokeWidth={2.5} />
          <Text style={styles.resetText}>Reset</Text>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {prefs.order.map((key, idx) => {
          const meta = SECTION_META[key];
          const Icon = meta.Icon;
          const enabled = isSectionEnabled(prefs, key);
          const isFirst = idx === 0;
          const isLast = idx === prefs.order.length - 1;

          return (
            <View key={key} style={[styles.sectionCard, !enabled && styles.sectionCardOff]}>
              {/* Visual Preview Thumbnail Above Controls */}
              <SectionMiniPreview sectionKey={key} enabled={enabled} />

              <View style={styles.controlsRow}>
                <View style={styles.iconBox}>
                  <Icon color={enabled ? p.primary : '#94A3B8'} size={16} strokeWidth={2.3} />
                </View>
                <View style={styles.rowCopy}>
                  <Text style={styles.rowTitle}>
                    {idx + 1}. {meta.title}
                  </Text>
                  <Text style={styles.rowSub} numberOfLines={1}>
                    {meta.sub}
                  </Text>
                </View>

                <View style={styles.orderBtns}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Move ${meta.title} up`}
                    disabled={isFirst}
                    onPress={() => reorder(key, -1)}
                    style={[styles.arrowBtn, isFirst && styles.arrowDisabled]}
                  >
                    <ArrowUp color={OBSIDIAN} size={15} strokeWidth={2.4} />
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Move ${meta.title} down`}
                    disabled={isLast}
                    onPress={() => reorder(key, 1)}
                    style={[styles.arrowBtn, isLast && styles.arrowDisabled]}
                  >
                    <ArrowDown color={OBSIDIAN} size={15} strokeWidth={2.4} />
                  </Pressable>
                </View>

                <Switch
                  accessibilityLabel={`Toggle ${meta.title}`}
                  value={enabled}
                  onValueChange={(v) => toggle(key, v)}
                  trackColor={{ false: '#CBD5E1', true: p.primary }}
                  thumbColor="#FFFFFF"
                />
              </View>
            </View>
          );
        })}

        <Text style={styles.note}>
          Updates appear live on your Home screen immediately — no restart needed.
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F8FAFC' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: spacing.pageMargin,
    paddingVertical: 12,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  backBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCopy: { flex: 1, gap: 1 },
  title: { fontFamily: fonts.extrabold, fontSize: 17.5, color: OBSIDIAN, letterSpacing: -0.3 },
  sub: { fontFamily: fonts.medium, fontSize: 12, color: '#64748B' },
  resetBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 36,
    paddingHorizontal: 10,
    borderRadius: radii.full,
    backgroundColor: '#ECFDF5',
  },
  resetText: { fontFamily: fonts.bold, fontSize: 12, color: p.primary },
  scroll: { padding: spacing.pageMargin, gap: 12, paddingBottom: 28 },
  sectionCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    overflow: 'hidden',
  },
  sectionCardOff: { borderColor: '#E2E8F0', backgroundColor: '#F8FAFC' },
  miniWrap: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  miniDisabled: { opacity: 0.4 },
  miniBanner: {
    height: 44,
    borderRadius: 10,
    backgroundColor: OBSIDIAN,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    overflow: 'hidden',
  },
  miniBannerText: { gap: 4 },
  miniBannerCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(52, 211, 153, 0.28)',
  },
  miniRebook: {
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    padding: 8,
    gap: 6,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  miniPill: { height: 10, borderRadius: 5 },
  miniSavings: {
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    padding: 8,
    gap: 5,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  miniTrack: { height: 4, borderRadius: 2, backgroundColor: '#E2E8F0', overflow: 'hidden' },
  miniFill: { width: '62%', height: '100%', backgroundColor: '#10B981' },
  miniExplore: { gap: 5 },
  miniSkyline: { height: 18, borderRadius: 6, backgroundColor: OBSIDIAN },
  miniPlaceCard: { flex: 1, height: 22, borderRadius: 6 },
  miniBar: { height: 4, borderRadius: 2 },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 60,
  },
  iconBox: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowCopy: { flex: 1, gap: 1 },
  rowTitle: { fontFamily: fonts.bold, fontSize: 13.5, color: '#0F172A' },
  rowSub: { fontFamily: fonts.regular, fontSize: 11, color: '#64748B' },
  orderBtns: { flexDirection: 'row', gap: 4 },
  arrowBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  arrowDisabled: { opacity: 0.3 },
  note: {
    fontFamily: fonts.medium,
    fontSize: 12,
    color: '#64748B',
    textAlign: 'center',
    paddingTop: 2,
  },
  pressed: { opacity: 0.82 },
});
