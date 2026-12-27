import { AlertTriangle, ArrowRight, CheckCircle2, ChevronDown, ChevronUp, Info, RefreshCw, Wallet } from 'lucide-react-native';
import { useState } from 'react';
import {
  ActivityIndicator,
  LayoutAnimation,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  UIManager,
  View,
} from 'react-native';
import type { DropOffBannerActionKey, DropOffBannerModel } from '../lib/dropoff-banner-view';
import { formatInrPaise } from '../../../wheelhouse-shared';
import { colors, fonts, radii } from '../theme/tokens';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

const p = colors.light;

type Props = {
  banner: DropOffBannerModel;
  busy?: boolean;
  carryOverLogged?: boolean;
  onConfirmCashUpI?: () => void;
  onRetryLink?: () => void;
  onLogNsfCarryOver?: () => void;
};

const VARIANT_STYLES: Record<
  DropOffBannerModel['variant'],
  { bg: string; border: string; accent: string; pill: string; pillText: string }
> = {
  green: {
    bg: '#ECFDF5',
    border: '#A7F3D0',
    accent: '#047857',
    pill: '#D1FAE5',
    pillText: '#065F46',
  },
  blue: {
    bg: '#EFF6FF',
    border: '#BFDBFE',
    accent: '#1D4ED8',
    pill: '#DBEAFE',
    pillText: '#1E40AF',
  },
  amber: {
    bg: '#FFFBEB',
    border: '#FDE68A',
    accent: '#B45309',
    pill: '#FEF3C7',
    pillText: '#92400E',
  },
};

export function DropOffPaymentBanner({
  banner,
  busy = false,
  carryOverLogged = false,
  onConfirmCashUpI,
  onRetryLink,
  onLogNsfCarryOver,
}: Props) {
  const [showDetails, setShowDetails] = useState(false);
  const tone = VARIANT_STYLES[banner.variant];
  const totalTripPaise = Math.max(0, (banner.cashToCollectPaise || 0) + (banner.onlineSharePaise || 0));
  const toggleDetails = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setShowDetails((prev) => !prev);
  };
  const Icon =
    banner.variant === 'amber' ? AlertTriangle : banner.variant === 'blue' ? Wallet : CheckCircle2;
  const actionHandlers: Partial<Record<DropOffBannerActionKey, (() => void) | undefined>> = {
    confirm_cash_upi: onConfirmCashUpI,
    retry_link: onRetryLink,
    log_nsf_carry_over: onLogNsfCarryOver,
  };

  return (
    <View
      accessibilityLabel={`Drop-off payment banner: ${banner.title}`}
      style={[styles.wrap, { backgroundColor: tone.bg, borderColor: tone.border }]}
    >
      <View style={styles.head}>
        <View style={[styles.iconWrap, { backgroundColor: tone.pill }]}>
          <Icon color={tone.accent} size={16} strokeWidth={2.5} />
        </View>
        <View style={styles.headCopy}>
          <Text style={[styles.kicker, { color: tone.accent }]} numberOfLines={1}>
            {banner.code === 'split_70_30'
              ? '70/30 SPLIT'
              : banner.code === 'online_100'
                ? '100% ONLINE'
                : 'NSF PENDING'}
          </Text>
          <Text style={styles.title} numberOfLines={2}>
            {banner.title}
          </Text>
        </View>
        {banner.variant === 'amber' && carryOverLogged ? (
          <View style={[styles.pill, { backgroundColor: tone.pill }]}>
            <Text style={[styles.pillText, { color: tone.pillText }]}>CARRY-OVER LOGGED</Text>
          </View>
        ) : null}
      </View>

      <Text style={[styles.headline, { color: tone.accent }]} maxFontSizeMultiplier={1.15}>
        {banner.headline}
      </Text>
      <Text style={styles.subline}>{banner.subline}</Text>

      {banner.code === 'split_70_30' || banner.code === 'online_100' ? (
        <View style={styles.earningsToggleWrap}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: showDetails }}
            onPress={toggleDetails}
            style={({ pressed }) => [styles.earningsChip, { borderColor: tone.border }, pressed && styles.pressed]}
          >
            <Text style={[styles.earningsChipText, { color: tone.accent }]} numberOfLines={1}>
              {showDetails
                ? 'Hide pilot earnings breakdown'
                : `Trip total ${formatInrPaise(totalTripPaise)} · Earnings breakdown`}
            </Text>
            {showDetails ? (
              <ChevronUp color={tone.accent} size={13} strokeWidth={2.5} />
            ) : (
              <ChevronDown color={tone.accent} size={13} strokeWidth={2.5} />
            )}
          </Pressable>

          {showDetails ? (
            <View style={styles.breakdownRow}>
              <View style={styles.breakdownCell}>
                <Text style={styles.cellLabel}>COLLECT DIRECT</Text>
                <Text style={[styles.cellValue, { color: tone.accent }]}>
                  {formatInrPaise(banner.cashToCollectPaise)}
                </Text>
              </View>
              <View style={styles.breakdownDivider} />
              <View style={styles.breakdownCell}>
                <Text style={styles.cellLabel}>ONLINE SECURED</Text>
                <Text style={styles.cellValue}>{formatInrPaise(banner.onlineSharePaise)}</Text>
              </View>
              <View style={styles.breakdownDivider} />
              <View style={styles.breakdownCell}>
                <Text style={styles.cellLabel}>TO WALLET</Text>
                <Text style={styles.cellValue}>{formatInrPaise(banner.walletCreditPaise)}</Text>
              </View>
            </View>
          ) : null}
        </View>
      ) : null}

      {banner.actions.length > 0 ? (
        <View style={styles.actions}>
          {banner.actions.map((action) => {
            const handler = actionHandlers[action.key];
            const primary = action.key === 'confirm_cash_upi';
            const done = action.key === 'log_nsf_carry_over' && carryOverLogged;
            return (
              <Pressable
                key={action.key}
                accessibilityRole="button"
                accessibilityLabel={action.label}
                disabled={busy || !handler || done}
                onPress={handler}
                style={({ pressed }) => [
                  styles.actionBtn,
                  primary
                    ? { backgroundColor: tone.accent, borderColor: tone.accent }
                    : { backgroundColor: '#FFFFFF', borderColor: tone.border },
                  (busy || !handler || done) && styles.disabled,
                  pressed && styles.pressed,
                ]}
              >
                {primary ? (
                  <CheckCircle2 color="#FFFFFF" size={14} strokeWidth={2.4} />
                ) : action.key === 'retry_link' ? (
                  <RefreshCw color={tone.accent} size={14} strokeWidth={2.4} />
                ) : (
                  <Info color={tone.accent} size={14} strokeWidth={2.4} />
                )}
                <Text
                  style={[
                    styles.actionText,
                    { color: primary ? '#FFFFFF' : tone.accent },
                  ]}
                  numberOfLines={1}
                >
                  {done ? 'Carry-Over Logged' : action.label}
                </Text>
                {primary && busy ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : action.key === 'retry_link' ? (
                  <ArrowRight color={tone.accent} size={13} strokeWidth={2.4} />
                ) : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}

      <Text style={[styles.disclosure, { color: p.onSurfaceVariant }]}>{banner.disclosure}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderRadius: radii.lg,
    borderWidth: 1,
    padding: 12,
    gap: 8,
    marginBottom: 4,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  iconWrap: {
    width: 30,
    height: 30,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headCopy: { flex: 1, gap: 0 },
  kicker: {
    fontFamily: fonts.bold,
    fontSize: 9.5,
    letterSpacing: 0.7,
  },
  title: { fontFamily: fonts.bold, fontSize: 13.5, color: '#0F172A', lineHeight: 17 },
  pill: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: radii.full,
  },
  pillText: { fontFamily: fonts.bold, fontSize: 8.5, letterSpacing: 0.4 },
  headline: {
    fontFamily: fonts.extrabold,
    fontSize: 19,
    letterSpacing: -0.3,
    fontVariant: ['tabular-nums'],
  },
  subline: {
    fontFamily: fonts.medium,
    fontSize: 12,
    color: '#334155',
    lineHeight: 16.5,
  },
  breakdownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.72)',
    borderRadius: radii.md,
    paddingVertical: 8,
    paddingHorizontal: 6,
  },
  breakdownCell: { flex: 1, alignItems: 'center', gap: 2 },
  breakdownDivider: { width: 1, height: 24, backgroundColor: 'rgba(15,23,42,0.1)' },
  cellLabel: {
    fontFamily: fonts.bold,
    fontSize: 8,
    color: p.onSurfaceVariant,
    letterSpacing: 0.4,
  },
  cellValue: {
    fontFamily: fonts.extrabold,
    fontSize: 12.5,
    color: '#0F172A',
    fontVariant: ['tabular-nums'],
  },
  actions: { gap: 6 },
  actionBtn: {
    minHeight: 42,
    borderRadius: radii.md,
    borderWidth: 1,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  actionText: { fontFamily: fonts.bold, fontSize: 12.5 },
  disabled: { opacity: 0.55 },
  pressed: { opacity: 0.82 },
  earningsToggleWrap: { gap: 6 },
  earningsChip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'rgba(255,255,255,0.72)',
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  earningsChipText: {
    fontFamily: fonts.bold,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  disclosure: { fontFamily: fonts.medium, fontSize: 10.5, lineHeight: 14 },
});
