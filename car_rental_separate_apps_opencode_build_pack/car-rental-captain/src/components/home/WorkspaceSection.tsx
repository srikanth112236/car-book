import * as Haptics from 'expo-haptics';
import { Image, type ImageProps } from 'expo-image';
import { ChevronRight } from 'lucide-react-native';
import { memo, useCallback } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { ASSETS_3D } from '../../constants/assets3d';
import { colors, fonts, radii } from '../../theme/tokens';
import { SectionLabel } from '../ui/Primitives';

const p = colors.light;

type AssetSource = NonNullable<ImageProps['source']>;

export type WorkspaceRoute =
  | '/offer'
  | '/heatmap'
  | '/scheduled'
  | '/shift-planner'
  | '/job-history'
  | '/vehicles'
  | '/kyc'
  | '/documents'
  | '/rewards'
  | '/plan'
  | '/support'
  | '/health'
  | '/training';

type QuickTile = {
  route: WorkspaceRoute;
  title: string;
  sub: string;
  asset: AssetSource;
  darkBg?: boolean;
};

type ListRow = {
  route: WorkspaceRoute;
  title: string;
  sub: string;
  asset: AssetSource;
  darkBg?: boolean;
  tone?: 'danger';
};

const QUICK_TILES: QuickTile[] = [
  {
    route: '/offer',
    title: 'Ride Offers',
    sub: 'Live trip queue',
    asset: ASSETS_3D.bonus.mapNavigation,
  },
  {
    route: '/heatmap',
    title: 'Demand Map',
    sub: 'High-fare zones',
    asset: ASSETS_3D.utility.heatmapFire,
    darkBg: true,
  },
  {
    route: '/scheduled',
    title: 'Scheduled',
    sub: 'Upcoming trips',
    asset: ASSETS_3D.utility.calendar,
  },
  {
    route: '/shift-planner',
    title: 'Shift Plan',
    sub: 'Peak hours',
    asset: ASSETS_3D.utility.streakFlame,
    darkBg: true,
  },
];

const WORKSPACE_ROWS: Omit<ListRow, 'sub'>[] = [
  {
    route: '/job-history',
    title: 'Job History',
    asset: ASSETS_3D.parcel.boxStack,
  },
  {
    route: '/vehicles',
    title: 'My Vehicles',
    asset: ASSETS_3D.vehicles.CAB_PRIME,
  },
  {
    route: '/kyc',
    title: 'KYC & Documents',
    asset: ASSETS_3D.mascot.kycCheck,
  },
  {
    route: '/rewards',
    title: 'Rewards & Milestones',
    asset: ASSETS_3D.mascot.trophy,
  },
  {
    route: '/plan',
    title: 'Partner Plan',
    asset: ASSETS_3D.utility.payoutVault,
    darkBg: true,
  },
  {
    route: '/support',
    title: 'Support & SOS',
    asset: ASSETS_3D.utility.sos,
    darkBg: true,
    tone: 'danger',
  },
];

const ROW_SUBTITLES: Record<string, string> = {
  '/job-history': 'Completed trips & deliveries',
  '/vehicles': 'Switch active vehicle',
  '/rewards': 'Slabs, bonuses & free days',
  '/plan': 'Passes & 0% commission',
  '/support': '24×7 pilot helpdesk',
};

type WorkspaceSectionProps = {
  kycStatus?: string;
  onNavigate: (route: WorkspaceRoute) => void;
};

export const WorkspaceSection = memo(function WorkspaceSection({
  kycStatus,
  onNavigate,
}: WorkspaceSectionProps) {
  const { width } = useWindowDimensions();
  const isWide = width >= 680;
  const tileWidthStyle = isWide ? styles.tileQuarter : styles.tileHalf;

  const handlePress = useCallback(
    (route: WorkspaceRoute) => {
      void Haptics.selectionAsync().catch(() => {});
      onNavigate(route);
    },
    [onNavigate],
  );

  return (
    <View style={styles.wrap}>
      {/* Live Ops Responsive Grid (2×2 on phones, 4×1 on tablets) */}
      <SectionLabel
        title="Live Operations"
        actionLabel="Docs Vault →"
        onAction={() => handlePress('/documents')}
      />
      <View style={styles.grid}>
        {QUICK_TILES.map((tile) => (
          <Pressable
            key={tile.route}
            accessibilityRole="button"
            accessibilityLabel={`${tile.title}, ${tile.sub}`}
            onPress={() => handlePress(tile.route)}
            style={({ pressed }) => [
              styles.tile,
              tileWidthStyle,
              pressed && styles.tilePressed,
            ]}
          >
            <View style={[styles.tileArtWrap, tile.darkBg && styles.darkArtBg]}>
              <Image
                source={tile.asset}
                style={styles.tileArt}
                contentFit="cover"
                cachePolicy="memory-disk"
              />
              <View
                pointerEvents="none"
                style={[styles.artVignette, tile.darkBg && styles.darkArtVignette]}
              />
            </View>
            <Text style={styles.tileTitle} numberOfLines={1}>
              {tile.title}
            </Text>
            <Text style={styles.tileSub} numberOfLines={1}>
              {tile.sub}
            </Text>
          </Pressable>
        ))}
      </View>

      {/* Grouped 3D List */}
      <SectionLabel title="Pilot Workspace" />
      <View style={styles.groupCard}>
        {WORKSPACE_ROWS.map((row, idx) => {
          const isLast = idx === WORKSPACE_ROWS.length - 1;
          const subtitle =
            row.route === '/kyc'
              ? kycStatus
                ? `Status: ${kycStatus}`
                : 'Verify license & RC'
              : ROW_SUBTITLES[row.route];

          return (
            <Pressable
              key={row.route}
              accessibilityRole="button"
              accessibilityLabel={`${row.title}, ${subtitle}`}
              onPress={() => handlePress(row.route)}
              style={({ pressed }) => [
                styles.row,
                !isLast && styles.rowDivider,
                pressed && styles.rowPressed,
              ]}
            >
              <View style={[styles.rowArtWrap, row.darkBg && styles.darkArtBg]}>
                <Image
                  source={row.asset}
                  style={styles.rowArt}
                  contentFit="cover"
                  cachePolicy="memory-disk"
                />
                <View
                  pointerEvents="none"
                  style={[styles.rowVignette, row.darkBg && styles.darkArtVignette]}
                />
              </View>
              <View style={styles.rowBody}>
                <Text
                  style={[styles.rowTitle, row.tone === 'danger' && styles.rowTitleDanger]}
                  numberOfLines={1}
                >
                  {row.title}
                </Text>
                <Text style={styles.rowSub} numberOfLines={1}>
                  {subtitle}
                </Text>
              </View>
              <ChevronRight color={p.outline} size={18} />
            </Pressable>
          );
        })}
      </View>

      {/* Utility Footer Strip with Custom 3D Icons */}
      <View style={styles.utilityRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Device Health"
          onPress={() => handlePress('/health')}
          style={({ pressed }) => [styles.utilityBtn, pressed && styles.tilePressed]}
        >
          <Image
            source={ASSETS_3D.utility.garageWrench}
            style={styles.utilityArt}
            contentFit="cover"
            cachePolicy="memory-disk"
          />
          <Text style={styles.utilityText} numberOfLines={1}>
            Device Health
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Safety and Training"
          onPress={() => handlePress('/training')}
          style={({ pressed }) => [styles.utilityBtn, pressed && styles.tilePressed]}
        >
          <Image
            source={ASSETS_3D.utility.trainingCap}
            style={styles.utilityArt}
            contentFit="cover"
            cachePolicy="memory-disk"
          />
          <Text style={styles.utilityText} numberOfLines={1}>
            Safety & Training
          </Text>
        </Pressable>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 8,
  },
  tile: {
    minHeight: 84,
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: 14,
    padding: 10,
    borderWidth: 1,
    borderColor: '#DDE6DF',
    gap: 3,
  },
  tileHalf: { width: '48.8%' },
  tileQuarter: { width: '23.6%' },
  tilePressed: { opacity: 0.86, transform: [{ scale: 0.98 }] },
  tileArtWrap: {
    width: 36,
    height: 36,
    borderRadius: 11,
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E8EEEA',
    marginBottom: 2,
  },
  darkArtBg: {
    backgroundColor: '#071A14',
    borderColor: 'rgba(167, 243, 208, 0.2)',
  },
  tileArt: { width: '100%', height: '100%' },
  artVignette: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(15, 23, 42, 0.06)',
  },
  rowVignette: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(15, 23, 42, 0.06)',
  },
  darkArtVignette: {
    borderColor: 'rgba(167, 243, 208, 0.14)',
  },
  tileTitle: { color: p.onBackground, fontFamily: fonts.bold, fontSize: 13 },
  tileSub: { color: p.onSurfaceVariant, fontFamily: fonts.medium, fontSize: 11 },
  groupCard: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#DDE6DF',
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 50,
    paddingHorizontal: 12,
    paddingVertical: 6,
    gap: 10,
  },
  rowDivider: { borderBottomWidth: 1, borderBottomColor: '#EEF2EF' },
  rowPressed: { backgroundColor: '#F4F8F5' },
  rowArtWrap: {
    width: 34,
    height: 34,
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E8EEEA',
  },
  rowArt: { width: '100%', height: '100%' },
  rowBody: { flex: 1, gap: 0 },
  rowTitle: { color: p.onBackground, fontFamily: fonts.bold, fontSize: 13.5 },
  rowTitleDanger: { color: '#B91C1C' },
  rowSub: { color: p.onSurfaceVariant, fontFamily: fonts.regular, fontSize: 11.5 },
  utilityRow: { flexDirection: 'row', gap: 8 },
  utilityBtn: {
    flex: 1,
    minHeight: 42,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    backgroundColor: p.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: '#DDE6DF',
    borderRadius: 12,
    paddingHorizontal: 10,
  },
  utilityArt: { width: 24, height: 24, borderRadius: 7 },
  utilityText: { color: p.onBackground, fontFamily: fonts.bold, fontSize: 12 },
});
