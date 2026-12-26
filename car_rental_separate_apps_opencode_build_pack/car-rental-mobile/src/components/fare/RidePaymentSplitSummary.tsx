import * as Haptics from 'expo-haptics';
import { ArrowRight, CheckCircle2, ChevronRight, ShieldCheck, X } from 'lucide-react-native';
import { useState } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  formatSplitAmount,
  resolveCustomerPaymentSplit,
  type CustomerPaymentSplitInput,
} from '../../lib/payment-split-view';
import { colors, fonts, radii } from '../../theme/tokens';

const p = colors.light;

/**
 * Ultra-compact customer-facing fare summary pill row.
 * Shows "Fare summary · ₹0 upfront · ₹XX to pilot" on a single crisp line.
 * Tapping opens a clean modal sheet with ONLY customer-relevant payment lines
 * (no inline card expansion, no 70/30 jargon, no pilot commission internals).
 */
export function RidePaymentSplitSummary({
  source,
  showDisclosure = false,
  style,
}: {
  source?: CustomerPaymentSplitInput | null;
  showDisclosure?: boolean;
  defaultExpanded?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const [open, setOpen] = useState(false);
  const insets = useSafeAreaInsets();
  const split = resolveCustomerPaymentSplit(source);
  if (!split) return null;

  const isOnline = split.bookingPaymentMode === 'online_100';
  const accent = isOnline ? '#1D4ED8' : '#047857';
  const bg = isOnline ? '#EFF6FF' : '#ECFDF5';
  const border = isOnline ? '#BFDBFE' : '#A7F3D0';
  const badgeBg = isOnline ? '#DBEAFE' : '#D1FAE5';
  const badgeText = isOnline ? '#1E40AF' : '#065F46';
  const settled = split.paid || split.companyShareStatus === 'confirmed';

  const oneLiner = isOnline
    ? settled
      ? 'Paid online · ₹0 at drop'
      : `₹0 upfront · ${formatSplitAmount(split.onlinePayablePaise)} online`
    : `₹0 upfront · ${formatSplitAmount(split.directPayablePaise)} after drop`;

  const openModal = () => {
    void Haptics.selectionAsync().catch(() => undefined);
    setOpen(true);
  };

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Fare summary: ${oneLiner}. Tap to view details`}
        onPress={openModal}
        style={({ pressed }) => [
          styles.card,
          { backgroundColor: bg, borderColor: border },
          pressed && styles.pressed,
          style,
        ]}
      >
        <View style={[styles.badge, { backgroundColor: badgeBg }]}>
          <Text style={[styles.badgeText, { color: badgeText }]} numberOfLines={1}>
            Fare summary
          </Text>
        </View>

        <View style={styles.summaryMid}>
          {settled ? (
            <CheckCircle2 color={accent} size={12} strokeWidth={2.6} />
          ) : (
            <ShieldCheck color={accent} size={12} strokeWidth={2.4} />
          )}
          <Text style={styles.oneLinerText} numberOfLines={1}>
            {oneLiner}
          </Text>
        </View>

        <ChevronRight color={accent} size={15} strokeWidth={2.5} />
      </Pressable>

      <Modal
        visible={open}
        transparent
        animationType="slide"
        statusBarTranslucent
        onRequestClose={() => setOpen(false)}
      >
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)}>
          <Pressable
            style={[styles.sheet, { paddingBottom: Math.max(20, insets.bottom + 14) }]}
            onPress={() => undefined}
          >
            <View style={styles.grabber} />

            <View style={styles.sheetHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.sheetTitle}>Fare summary</Text>
                <Text style={styles.sheetSub}>
                  {isOnline
                    ? 'Paid online · nothing to pay the pilot'
                    : 'No payment needed to book · pay after drop-off'}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close fare summary"
                hitSlop={10}
                onPress={() => setOpen(false)}
                style={styles.closeBtn}
              >
                <X color={p.onSurfaceVariant} size={18} strokeWidth={2.4} />
              </Pressable>
            </View>

            <View style={[styles.totalBox, { backgroundColor: bg, borderColor: border }]}>
              <Text style={[styles.totalEyebrow, { color: accent }]}>TOTAL PAYABLE</Text>
              <Text style={styles.totalAmount}>
                {formatSplitAmount(
                  Math.max(0, split.onlinePayablePaise + (isOnline ? 0 : split.directPayablePaise)),
                )}
              </Text>
              {split.discountAppliedPaise > 0 ? (
                <Text style={styles.discountNote}>
                  Includes −{formatSplitAmount(split.discountAppliedPaise)} discount
                </Text>
              ) : null}
            </View>

            <View style={styles.linesCard}>
              <View style={styles.lineBox}>
                <Text style={styles.lineLabel}>{split.onlineLabel}</Text>
                <Text style={styles.lineValue}>
                  {formatSplitAmount(split.onlinePayablePaise)}
                </Text>
              </View>

              <ArrowRight color={accent} size={16} strokeWidth={2.4} />

              <View style={styles.lineBox}>
                <Text style={styles.lineLabel}>{split.directLabel}</Text>
                <Text style={[styles.lineValue, !isOnline && styles.lineValueAccent]}>
                  {isOnline ? '₹0' : formatSplitAmount(split.directPayablePaise)}
                </Text>
              </View>
            </View>

            <Text style={styles.timingHint}>
              {isOnline
                ? 'Pay the full fare in the app after your ride ends.'
                : 'Pay the online share in the app and the remaining Cash/UPI directly to your pilot after drop-off.'}
            </Text>

            {showDisclosure ? (
              <Text style={styles.disclosure}>{split.disclosure}</Text>
            ) : null}

            <Pressable
              accessibilityRole="button"
              onPress={() => setOpen(false)}
              style={({ pressed }) => [
                styles.doneBtn,
                { backgroundColor: accent },
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.doneText}>Got it</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radii.md,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 38,
  },
  pressed: { opacity: 0.8 },
  badge: {
    borderRadius: radii.full,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  badgeText: {
    fontFamily: fonts.bold,
    fontSize: 10,
    letterSpacing: 0.2,
  },
  summaryMid: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minWidth: 0,
  },
  oneLinerText: {
    fontFamily: fonts.semibold,
    fontSize: 11.5,
    color: '#0F172A',
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingHorizontal: 18,
    paddingTop: 10,
    gap: 14,
  },
  grabber: {
    alignSelf: 'center',
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#CBD5E1',
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  sheetTitle: {
    fontFamily: fonts.extrabold,
    fontSize: 17,
    color: '#0F172A',
  },
  sheetSub: {
    fontFamily: fonts.medium,
    fontSize: 12,
    color: p.onSurfaceVariant,
    marginTop: 1,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  totalBox: {
    borderRadius: radii.lg,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 2,
  },
  totalEyebrow: {
    fontFamily: fonts.bold,
    fontSize: 10,
    letterSpacing: 0.6,
  },
  totalAmount: {
    fontFamily: fonts.extrabold,
    fontSize: 26,
    color: '#0F172A',
    fontVariant: ['tabular-nums'],
  },
  discountNote: {
    fontFamily: fonts.semibold,
    fontSize: 11.5,
    color: '#047857',
  },
  linesCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#F8FAFC',
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  lineBox: {
    flex: 1,
    gap: 2,
  },
  lineLabel: {
    fontFamily: fonts.semibold,
    fontSize: 11,
    color: p.onSurfaceVariant,
  },
  lineValue: {
    fontFamily: fonts.extrabold,
    fontSize: 16,
    color: '#0F172A',
    fontVariant: ['tabular-nums'],
  },
  lineValueAccent: { color: '#047857' },
  timingHint: {
    fontFamily: fonts.medium,
    fontSize: 12,
    lineHeight: 17,
    color: '#334155',
  },
  disclosure: {
    fontFamily: fonts.medium,
    fontSize: 11,
    lineHeight: 15,
    color: '#64748B',
  },
  doneBtn: {
    borderRadius: radii.md,
    minHeight: 46,
    alignItems: 'center',
    justifyContent: 'center',
  },
  doneText: {
    fontFamily: fonts.bold,
    fontSize: 14.5,
    color: '#FFFFFF',
  },
});
