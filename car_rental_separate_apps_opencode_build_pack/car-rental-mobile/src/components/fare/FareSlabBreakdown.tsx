import * as Haptics from 'expo-haptics';
import { useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronRight, Receipt, ShieldCheck, Sparkles, X } from 'lucide-react-native';
import { colors, fonts, radii, spacing } from '../../theme/tokens';
import {
  fareBreakdownDiscountCopy,
  fareBreakdownDiscountPct,
  fareBreakdownLines,
  fareBreakdownSummaryChip,
  formatFareAmount,
  normalizeFareBreakdown,
  type FareBreakdownView,
} from '../../lib/fare-breakdown-view';

const p = colors.light;

export type FareFallbackRow = { label: string; amountPaise: number };

export interface FareBreakdownSourceProps {
  fareBreakdown?: Record<string, any> | null;
  totalPaise: number;
  discountPaise?: number;
  discountLabel?: string;
  fallbackRows?: FareFallbackRow[];
}

function kmRangeLabel(fromKm: number, toKm: number | null): string {
  if (toKm === null || toKm === undefined) return `${fromKm}+ km`;
  return `${fromKm}–${toKm} km`;
}

function BreakdownSection({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      <View style={styles.sectionCard}>{children}</View>
    </View>
  );
}

function BreakdownRow({
  label,
  value,
  sub,
  valueTone,
  bold,
}: {
  label: string;
  value: string;
  sub?: string;
  valueTone?: 'green' | 'muted';
  bold?: boolean;
}) {
  return (
    <View style={styles.row}>
      <View style={styles.rowLeft}>
        <Text style={[styles.rowLabel, bold && styles.rowLabelBold]}>{label}</Text>
        {sub ? <Text style={styles.rowSub}>{sub}</Text> : null}
      </View>
      <Text
        style={[
          styles.rowValue,
          valueTone === 'green' && styles.rowValueGreen,
          valueTone === 'muted' && styles.rowValueMuted,
          bold && styles.rowValueBold,
        ]}
      >
        {value}
      </Text>
    </View>
  );
}

function FareTotalBox({ bd }: { bd: FareBreakdownView }) {
  return (
    <View style={styles.totalBox}>
      <View style={styles.totalTop}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.totalEyebrow}>TOTAL PAYABLE</Text>
          <Text style={styles.totalValue}>{formatFareAmount(bd.payableTotalPaise)}</Text>
          <Text style={styles.totalSub}>{bd.distance.label}</Text>
        </View>
        <View style={styles.vehiclePill}>
          <Text style={styles.vehiclePillText}>{bd.vehicleLabel}</Text>
        </View>
      </View>
      <View style={styles.pillRow}>
        {bd.platformFee.waived ? (
          <View style={[styles.miniPill, styles.miniPillGreen]}>
            <Text style={styles.miniPillGreenText}>₹0 platform fee · Pass</Text>
          </View>
        ) : (
          <View style={[styles.miniPill, styles.miniPillAmber]}>
            <Text style={styles.miniPillAmberText}>
              {formatFareAmount(bd.platformFee.feePaise)} platform fee
            </Text>
          </View>
        )}
        {bd.discount.appliedPaise > 0 ? (
          <View style={[styles.miniPill, styles.miniPillGreen]}>
            <Sparkles color="#047857" size={10.5} strokeWidth={2.5} />
            <Text style={styles.miniPillGreenText}>
              −{formatFareAmount(bd.discount.appliedPaise)} discount
            </Text>
          </View>
        ) : null}
        {bd.discount.monthlyCapPaise > 0 ? (
          <View style={[styles.miniPill, styles.miniPillNeutral]}>
            <Text style={styles.miniPillNeutralText}>{bd.discount.capLabel}</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

function BreakdownBody({
  bd,
  totalPaise,
  discountPaise,
  discountLabel,
  fallbackRows,
}: {
  bd: FareBreakdownView;
  totalPaise: number;
  discountPaise: number;
  discountLabel?: string;
  fallbackRows: FareFallbackRow[];
}) {
  const lines = fareBreakdownLines(bd);
  const lineSource: FareFallbackRow[] =
    lines.length > 0 ? lines.map((line) => ({ label: line.label, amountPaise: line.amountPaise })) : fallbackRows;
  const platformFeeValue =
    bd.platformFee.chargePaise > 0 || bd.discount.appliedPaise > 0
      ? formatFareAmount(bd.platformFee.chargePaise)
      : formatFareAmount(0);
  const [distanceFare] = [bd.distanceFarePaise];
  const useFallbackDiscount = bd.discount.appliedPaise <= 0 && discountPaise > 0;
  const discountValue = useFallbackDiscount ? discountPaise : bd.discount.appliedPaise;
  const ruleLabel =
    bd.discount.ruleLabel || (useFallbackDiscount ? discountLabel : undefined) || 'Instant ride discount';
  const payable = useFallbackDiscount ? totalPaise : bd.payableTotalPaise || totalPaise;
  const discountPct = fareBreakdownDiscountPct(bd);

  return (
    <>
      <FareTotalBox bd={bd} />

      <BreakdownSection title="FARE BREAKDOWN">
        {lineSource.map((row, index) => {
          const isFee = row.label.toLowerCase().includes('platform fee');
          return (
            <BreakdownRow
              key={`${row.label}-${index}`}
              label={row.label}
              value={
                isFee && bd.platformFee.waived
                  ? 'Waived'
                  : formatFareAmount(row.amountPaise)
              }
              valueTone={isFee && bd.platformFee.waived ? 'green' : undefined}
            />
          );
        })}
        {lineSource.length === 0 ? (
          <BreakdownRow label="Fare subtotal" value={formatFareAmount(bd.fareSubtotalPaise)} />
        ) : null}
        <View style={styles.divider} />
        {discountValue > 0 ? (
          <>
            <BreakdownRow
              label="Fare before discount"
              value={formatFareAmount(bd.totalChargePaise + discountValue)}
            />
            <BreakdownRow
              label={`Ride discount · ${ruleLabel}`}
              value={`−${formatFareAmount(discountValue)}`}
              valueTone="green"
            />
          </>
        ) : null}
        <BreakdownRow
          label={discountValue > 0 ? 'Total after discount' : 'Total fare locked'}
          value={formatFareAmount(payable)}
          bold
        />
      </BreakdownSection>

      <BreakdownSection title="PER-KM DISTANCE SLABS">
        <BreakdownRow
          label="Distance fare"
          value={formatFareAmount(distanceFare)}
          sub={bd.distance.label}
        />
        {bd.distanceSlabs.length > 0 ? (
          bd.distanceSlabs.map((slab, index) => (
            <View key={`${slab.fromKm}-${slab.toKm ?? 'plus'}-${index}`} style={styles.slabRow}>
              <View style={styles.slabCopy}>
                <Text style={styles.slabRange}>{kmRangeLabel(slab.fromKm, slab.toKm)}</Text>
                <Text style={styles.slabSub}>
                  {slab.billable ? `@ ${formatFareAmount(slab.perKmPaise)}/km` : 'Included in base'}
                  {slab.label ? ` · ${slab.label}` : ''}
                </Text>
              </View>
              <Text style={[styles.slabAmount, !slab.billable && styles.rowValueMuted]}>
                {slab.billable ? formatFareAmount(slab.amountPaise) : 'Included'}
              </Text>
            </View>
          ))
        ) : (
          <Text style={styles.note}>Per-km split is not itemized for this ride.</Text>
        )}
      </BreakdownSection>

      <BreakdownSection title="INSTANT DISCOUNT & MONTHLY CAP">
        <BreakdownRow
          label="Discount applied"
          value={discountValue > 0 ? `−${formatFareAmount(discountValue)}` : formatFareAmount(0)}
          sub={discountValue > 0 ? ruleLabel : undefined}
          valueTone={discountValue > 0 ? 'green' : undefined}
        />
        <BreakdownRow
          label={bd.discount.capLabel}
          value={`${formatFareAmount(bd.discount.monthlyRemainingPaise)} left`}
          valueTone="green"
          sub={`${formatFareAmount(bd.discount.monthlyUsedPaise)} used this month of ${formatFareAmount(bd.discount.monthlyCapPaise)} cap`}
        />
        <View style={styles.capTrack} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: discountPct }}>
          <View style={[styles.capFill, { width: `${discountPct}%` }]} />
        </View>
        <Text style={styles.note}>
          {bd.discount.passActive
            ? 'Pass active · 5%–10% off every ride (up to ₹50/ride, ₹349/month cap).'
            : '5% off rides 1, 3 & 5 (up to ₹30/ride, ₹149/month cap).'}
        </Text>
        <Text style={styles.noteSoft}>{fareBreakdownDiscountCopy(bd)}</Text>
      </BreakdownSection>

      <BreakdownSection title="PLATFORM FEE">
        <BreakdownRow
          label="Platform fee per ride"
          value={formatFareAmount(bd.platformFee.feePaise || 300)}
          sub="Charged on each completed ride (not per km)"
        />
        <BreakdownRow
          label="This ride"
          value={platformFeeValue}
          valueTone={bd.platformFee.waived ? 'green' : undefined}
          sub={bd.platformFee.waived ? 'Waived (active Pass)' : 'Included in total fare'}
        />
        <Text style={styles.note}>
          {bd.platformFee.waived
            ? 'Platform fee is waived on this ride.'
            : `Platform fee is ${formatFareAmount(bd.platformFee.feePaise || 300)} per ride.`}
        </Text>
      </BreakdownSection>
    </>
  );
}

export function FareSlabBreakdownSheet({
  visible,
  onClose,
  fareBreakdown,
  totalPaise = 0,
  discountPaise = 0,
  discountLabel,
  fallbackRows = [],
}: FareBreakdownSourceProps & {
  visible: boolean;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const bd = useMemo(() => normalizeFareBreakdown(fareBreakdown), [fareBreakdown]);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityRole="button"
          accessibilityLabel="Close fare breakdown"
          onPress={onClose}
        />
        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) }]}>
          <View style={styles.grabber} />
          <View style={styles.sheetHeader}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.sheetTitle}>Fare &amp; Slab Breakdown</Text>
              <Text style={styles.sheetSub}>
                {bd
                  ? `${bd.vehicleLabel} · server-locked transparent fare`
                  : 'Server-locked fare summary'}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close fare breakdown"
              onPress={onClose}
              hitSlop={10}
              style={styles.closeBtn}
            >
              <X color={p.onSurfaceVariant} size={18} strokeWidth={2.4} />
            </Pressable>
          </View>
          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.sheetScroll}
          >
            {bd ? (
              <BreakdownBody
                bd={bd}
                totalPaise={totalPaise}
                discountPaise={discountPaise}
                discountLabel={discountLabel}
                fallbackRows={fallbackRows}
              />
            ) : (
              <View style={styles.totalBox}>
                <Text style={styles.totalEyebrow}>TOTAL PAYABLE</Text>
                <Text style={styles.totalValue}>{formatFareAmount(totalPaise)}</Text>
                {discountPaise > 0 ? (
                  <BreakdownRow
                    label={discountLabel || 'Ride discount'}
                    value={`−${formatFareAmount(discountPaise)}`}
                    valueTone="green"
                  />
                ) : null}
                {fallbackRows.map((row, idx) => (
                  <BreakdownRow
                    key={`${row.label}-${idx}`}
                    label={row.label}
                    value={formatFareAmount(row.amountPaise)}
                  />
                ))}
                <Text style={styles.note}>
                  Detailed per-km slab data will appear here for new rides after the tuned rules
                  rollout. Your total payable stays server-locked.
                </Text>
              </View>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

/** Inline pressable row + sheet, for dropping inside existing fare hero cards. */
export function FareBreakdownLink(
  props: FareBreakdownSourceProps & { compact?: boolean; label?: string },
) {
  const [open, setOpen] = useState(false);
  const bd = useMemo(() => normalizeFareBreakdown(props.fareBreakdown), [props.fareBreakdown]);
  const chip = bd ? fareBreakdownSummaryChip(bd) : '';
  return (
    <>
      {props.compact ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open fare and slab breakdown"
          onPress={() => setOpen(true)}
          style={({ pressed }) => [styles.compactBtn, pressed && styles.pressed]}
        >
          <Receipt color={p.primary} size={13} strokeWidth={2.3} />
          <Text style={styles.compactBtnText} numberOfLines={1}>
            {props.label || 'Fare'}
          </Text>
        </Pressable>
      ) : (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Open fare and slab breakdown"
        onPress={() => setOpen(true)}
        style={({ pressed }) => [styles.linkRow, pressed && styles.pressed]}
      >
        <View style={styles.linkIcon}>
          <Receipt color={p.primary} size={15} strokeWidth={2.3} />
        </View>
        <View style={{ flex: 1, gap: 1 }}>
          <Text style={styles.linkTitle}>Fare &amp; Slab Breakdown</Text>
          <Text style={styles.linkSub} numberOfLines={2}>
            {chip || 'Per-km slab rates, ₹3 platform fee, discounts & monthly cap'}
          </Text>
        </View>
        <ChevronRight color={p.primary} size={17} strokeWidth={2.5} />
      </Pressable>
      )}
      <FareSlabBreakdownSheet
        visible={open}
        onClose={() => setOpen(false)}
        {...props}
      />
    </>
  );
}

/**
 * Clean summary fare card for booking / payment / receipt screens with an
 * expandable "Fare & Slab Breakdown" drawer. Keeps the main screen uncluttered.
 */
export function FareSummaryCard({
  title = 'Fare summary',
  subtitle,
  compact = false,
  style,
  ...source
}: FareBreakdownSourceProps & {
  title?: string;
  subtitle?: string;
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const [open, setOpen] = useState(false);
  const bd = useMemo(() => normalizeFareBreakdown(source.fareBreakdown), [source.fareBreakdown]);
  const totalText = formatFareAmount(source.totalPaise);
  const savedPaise = bd?.discount.appliedPaise || source.discountPaise || 0;
  const savedText = savedPaise > 0 ? `−${formatFareAmount(savedPaise)}` : '';
  const openModal = () => {
    void Haptics.selectionAsync().catch(() => undefined);
    setOpen(true);
  };

  if (compact) {
    return (
      <>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${title}: ${totalText}${savedText ? `, saving ${savedText}` : ''}${subtitle ? `, ${subtitle}` : ''}. Tap to view fare and slab breakdown`}
          onPress={openModal}
          style={({ pressed }) => [styles.compactBar, pressed && styles.pressed, style]}
        >
          <View style={styles.compactBadge}>
            <Text style={styles.compactBadgeText} numberOfLines={1}>
              {title}
            </Text>
          </View>

          <View style={styles.compactMid}>
            <ShieldCheck color="#047857" size={12.5} strokeWidth={2.4} />
            <Text style={styles.compactTotal} numberOfLines={1}>
              {totalText}
            </Text>
            {savedText ? (
              <View style={styles.compactSavePill}>
                <Text style={styles.compactSaveText} numberOfLines={1}>
                  {savedText}
                </Text>
              </View>
            ) : subtitle ? (
              <Text style={styles.compactMeta} numberOfLines={1}>
                · {subtitle}
              </Text>
            ) : null}
          </View>

          <Text style={styles.compactAction} numberOfLines={1}>
            Details
          </Text>
          <ChevronRight color="#047857" size={15} strokeWidth={2.5} />
        </Pressable>

        <FareSlabBreakdownSheet
          visible={open}
          onClose={() => setOpen(false)}
          {...source}
        />
      </>
    );
  }

  const chip = bd ? fareBreakdownSummaryChip(bd) : '';
  const fallbackChip =
    (source.discountPaise ?? 0) > 0
      ? `Discount −${formatFareAmount(source.discountPaise)}${source.discountLabel ? ` · ${source.discountLabel}` : ''}`
      : '';
  const discountLine = bd ? fareBreakdownDiscountCopy(bd) : '';

  return (
    <View style={[styles.summaryCard, style]}>
      <View style={styles.summaryHead}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.summaryEyebrow}>{title.toUpperCase()}</Text>
          {subtitle ? <Text style={styles.summarySub}>{subtitle}</Text> : null}
        </View>
        <View style={styles.lockPill}>
          <ShieldCheck color={p.primary} size={11.5} strokeWidth={2.4} />
          <Text style={styles.lockPillText}>Server locked</Text>
        </View>
      </View>
      <View style={styles.summaryAmountRow}>
        <Text style={styles.summaryAmount}>{totalText}</Text>
        {bd && bd.discount.appliedPaise > 0 ? (
          <View style={styles.savePill}>
            <Text style={styles.savePillText}>
              −{formatFareAmount(bd.discount.appliedPaise)} off
            </Text>
          </View>
        ) : null}
      </View>
      {chip || fallbackChip ? (
        <Text style={styles.summaryChip} numberOfLines={2}>
          {chip || fallbackChip}
        </Text>
      ) : null}
      {discountLine ? (
        <Text style={styles.summaryMeta} numberOfLines={2}>
          {discountLine}
        </Text>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Open fare and slab breakdown"
        onPress={openModal}
        style={({ pressed }) => [styles.linkRow, pressed && styles.pressed]}
      >
        <View style={styles.linkIcon}>
          <Receipt color={p.primary} size={15} strokeWidth={2.3} />
        </View>
        <View style={{ flex: 1, gap: 1 }}>
          <Text style={styles.linkTitle}>Fare &amp; Slab Breakdown</Text>
          <Text style={styles.linkSub} numberOfLines={1}>
            Per-km rates · discounts · ₹3 platform fee · slabs
          </Text>
        </View>
        <ChevronRight color={p.primary} size={17} strokeWidth={2.5} />
      </Pressable>
      <FareSlabBreakdownSheet
        visible={open}
        onClose={() => setOpen(false)}
        {...source}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.75 },
  compactBtn: {
    minHeight: 36,
    borderRadius: 9,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DCE5DF',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 8,
  },
  compactBtnText: { fontFamily: fonts.bold, fontSize: 11.5, color: p.primary },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(10, 22, 16, 0.46)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: p.surfaceContainerLowest,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    maxHeight: '90%',
    paddingHorizontal: spacing.pageMargin,
    paddingTop: 8,
  },
  grabber: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#D5DED7',
    marginBottom: 10,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingBottom: 10,
  },
  sheetTitle: { fontFamily: fonts.extrabold, fontSize: 18, color: p.onBackground },
  sheetSub: { fontFamily: fonts.medium, fontSize: 11.5, color: p.onSurfaceVariant },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: p.surfaceContainerLow,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetScroll: { paddingBottom: 12, gap: 12 },
  totalBox: {
    backgroundColor: '#0E1A14',
    borderRadius: radii.lg,
    padding: 14,
    gap: 10,
  },
  totalTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  totalEyebrow: {
    fontFamily: fonts.bold,
    fontSize: 10,
    letterSpacing: 0.9,
    color: '#A7F3D0',
  },
  totalValue: {
    fontFamily: fonts.extrabold,
    fontSize: 28,
    lineHeight: 32,
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
  totalSub: { fontFamily: fonts.medium, fontSize: 11.5, color: '#C7D6CD', lineHeight: 16 },
  vehiclePill: {
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderRadius: radii.full,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  vehiclePillText: { fontFamily: fonts.bold, fontSize: 11, color: '#FFFFFF' },
  pillRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  miniPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: radii.full,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  miniPillGreen: { backgroundColor: 'rgba(16,185,129,0.2)' },
  miniPillGreenText: { fontFamily: fonts.bold, fontSize: 10.5, color: '#D1FAE5' },
  miniPillAmber: { backgroundColor: 'rgba(245,158,11,0.22)' },
  miniPillAmberText: { fontFamily: fonts.bold, fontSize: 10.5, color: '#FDE68A' },
  miniPillNeutral: { backgroundColor: 'rgba(255,255,255,0.12)' },
  miniPillNeutralText: { fontFamily: fonts.bold, fontSize: 10.5, color: '#E5EFE8' },
  section: { gap: 6 },
  sectionTitle: {
    fontFamily: fonts.bold,
    fontSize: 10.5,
    letterSpacing: 0.8,
    color: p.onSurfaceVariant,
  },
  sectionCard: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: '#E3EAE5',
    paddingHorizontal: 12,
    paddingVertical: 4,
    gap: 2,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 7,
  },
  rowLeft: { flex: 1, gap: 2 },
  rowLabel: { fontFamily: fonts.medium, fontSize: 12.5, color: p.onSurfaceVariant, lineHeight: 17 },
  rowLabelBold: { fontFamily: fonts.extrabold, color: p.onBackground, fontSize: 13.5 },
  rowSub: { fontFamily: fonts.medium, fontSize: 11, color: p.onSurfaceVariant, lineHeight: 15 },
  rowValue: {
    fontFamily: fonts.bold,
    fontSize: 12.5,
    color: p.onBackground,
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
    flexShrink: 0,
    maxWidth: '48%',
  },
  rowValueGreen: { color: '#047857' },
  rowValueMuted: { color: p.onSurfaceVariant },
  rowValueBold: { fontFamily: fonts.extrabold, fontSize: 14, color: p.primary },
  divider: { height: 1, backgroundColor: '#EDF2EE', marginVertical: 2 },
  slabRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingVertical: 7,
    paddingHorizontal: 8,
    borderRadius: radii.md,
  },
  slabRowCurrent: { backgroundColor: '#ECFDF5' },
  slabCopy: { flex: 1, gap: 2 },
  slabRange: { fontFamily: fonts.bold, fontSize: 12.5, color: p.onBackground },
  slabRangeCurrent: { color: '#047857' },
  slabSub: { fontFamily: fonts.medium, fontSize: 10.5, color: p.onSurfaceVariant, lineHeight: 14 },
  slabAmount: {
    fontFamily: fonts.extrabold,
    fontSize: 12.5,
    color: p.onBackground,
    fontVariant: ['tabular-nums'],
  },
  slabAmountCurrent: { color: '#047857' },
  capTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: '#E6EEE8',
    overflow: 'hidden',
    marginTop: 2,
    marginBottom: 4,
  },
  capFill: { height: '100%', borderRadius: 3, backgroundColor: '#10B981' },
  commissionHeadline: {
    fontFamily: fonts.bold,
    fontSize: 12,
    color: p.primary,
    lineHeight: 17,
    paddingVertical: 7,
  },
  note: {
    fontFamily: fonts.medium,
    fontSize: 11,
    color: p.onSurfaceVariant,
    lineHeight: 15,
    paddingVertical: 6,
  },
  noteSoft: {
    fontFamily: fonts.medium,
    fontSize: 10.5,
    color: p.onSurfaceVariant,
    lineHeight: 14,
    paddingBottom: 6,
  },
  disclosureBox: {
    backgroundColor: '#F4F8F5',
    borderRadius: radii.lg,
    padding: 12,
    gap: 4,
  },
  disclosureTitle: {
    fontFamily: fonts.bold,
    fontSize: 10,
    letterSpacing: 0.8,
    color: p.onSurfaceVariant,
    marginBottom: 2,
  },
  disclosureText: {
    fontFamily: fonts.medium,
    fontSize: 11,
    color: p.onSurfaceVariant,
    lineHeight: 15,
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    backgroundColor: '#F3F8F4',
    borderWidth: 1,
    borderColor: '#D7E7DC',
    borderRadius: radii.md,
    paddingHorizontal: 10,
    paddingVertical: 9,
    marginTop: 6,
  },
  linkIcon: {
    width: 28,
    height: 28,
    borderRadius: 9,
    backgroundColor: '#E3F3E8',
    alignItems: 'center',
    justifyContent: 'center',
  },
  linkTitle: { fontFamily: fonts.extrabold, fontSize: 12.5, color: p.onBackground },
  linkSub: { fontFamily: fonts.medium, fontSize: 10.5, color: p.onSurfaceVariant, lineHeight: 14 },
  summaryCard: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: '#DDE6DF',
    padding: 12,
    gap: 4,
  },
  compactBar: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
    borderRadius: radii.md,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 40,
  },
  compactBadge: {
    backgroundColor: '#D1FAE5',
    borderRadius: radii.full,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  compactBadgeText: {
    fontFamily: fonts.bold,
    fontSize: 10,
    letterSpacing: 0.2,
    color: '#065F46',
  },
  compactMid: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minWidth: 0,
  },
  compactTotal: {
    fontFamily: fonts.extrabold,
    fontSize: 13,
    color: '#0F172A',
    fontVariant: ['tabular-nums'],
  },
  compactSavePill: {
    backgroundColor: '#D1FAE5',
    borderRadius: radii.full,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
  },
  compactSaveText: {
    fontFamily: fonts.bold,
    fontSize: 10,
    color: '#065F46',
    fontVariant: ['tabular-nums'],
  },
  compactMeta: {
    fontFamily: fonts.medium,
    fontSize: 11,
    color: '#334155',
    flexShrink: 1,
  },
  compactAction: {
    fontFamily: fonts.bold,
    fontSize: 11,
    color: '#047857',
  },
  summaryHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  summaryEyebrow: {
    fontFamily: fonts.bold,
    fontSize: 10,
    letterSpacing: 0.8,
    color: p.onSurfaceVariant,
  },
  summarySub: { fontFamily: fonts.medium, fontSize: 11, color: p.onSurfaceVariant },
  lockPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#EAF6EE',
    borderRadius: radii.full,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  lockPillText: { fontFamily: fonts.bold, fontSize: 10, color: p.primary },
  summaryAmountRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  summaryAmount: {
    fontFamily: fonts.extrabold,
    fontSize: 23,
    lineHeight: 27,
    color: p.onBackground,
    fontVariant: ['tabular-nums'],
  },
  savePill: {
    backgroundColor: '#D1FAE5',
    borderRadius: radii.full,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  savePillText: { fontFamily: fonts.bold, fontSize: 10.5, color: '#065F46' },
  summaryChip: { fontFamily: fonts.semibold, fontSize: 11.5, color: '#047857', lineHeight: 15 },
  summaryMeta: { fontFamily: fonts.medium, fontSize: 11, color: p.onSurfaceVariant, lineHeight: 15 },
});
