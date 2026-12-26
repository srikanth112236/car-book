import { ChevronRight } from 'lucide-react-native';
import type { ComponentType, ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { colors, elevation, fonts, radii, spacing } from '../../theme/tokens';

const p = colors.light;

export function AppCard({
  children,
  style,
  padded = true,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  padded?: boolean;
}) {
  return (
    <View style={[s.card, padded && s.cardPad, style]}>
      {children}
    </View>
  );
}

export type PillTone = 'emerald' | 'amber' | 'danger' | 'neutral' | 'dark';

const PILL_STYLES: Record<PillTone, { bg: string; fg: string }> = {
  emerald: { bg: '#ECFDF5', fg: p.primary },
  amber: { bg: '#FEF3C7', fg: '#92400E' },
  danger: { bg: '#FEF2F2', fg: '#B91C1C' },
  neutral: { bg: '#F0F5F0', fg: p.onSurfaceVariant },
  dark: { bg: '#181D1A', fg: '#FFFFFF' },
};

export function StatusPill({
  label,
  tone = 'emerald',
}: {
  label: string;
  tone?: PillTone;
}) {
  const c = PILL_STYLES[tone];
  return (
    <View style={[s.pill, { backgroundColor: c.bg }]}>
      <Text style={[s.pillText, { color: c.fg }]}>{label}</Text>
    </View>
  );
}

export function MetricTile({
  label,
  value,
  sub,
  accent,
}: {
  label: string;
  value: string;
  sub?: string;
  accent?: string;
}) {
  return (
    <View style={s.metric}>
      <Text style={s.metricLabel} numberOfLines={1}>{label}</Text>
      <Text style={[s.metricValue, accent ? { color: accent } : null]} numberOfLines={1}>
        {value}
      </Text>
      {sub ? <Text style={s.metricSub} numberOfLines={1}>{sub}</Text> : null}
    </View>
  );
}

export function SectionLabel({
  title,
  actionLabel,
  onAction,
}: {
  title: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <View style={s.sectionRow}>
      <Text style={s.sectionTitle}>{title}</Text>
      {actionLabel && onAction ? (
        <Pressable accessibilityRole="button" onPress={onAction} hitSlop={8}>
          <Text style={s.sectionAction}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function ActionRow({
  title,
  subtitle,
  Icon,
  iconColor,
  right,
  showDivider = false,
  onPress,
}: {
  title: string;
  subtitle?: string;
  Icon: ComponentType<{ color?: string; size?: number; strokeWidth?: number }>;
  iconColor?: string;
  right?: ReactNode;
  showDivider?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [s.actionRow, showDivider && s.actionDivider, pressed && s.pressed]}
    >
      <View style={s.actionIconBox}>
        <Icon color={iconColor ?? p.primary} size={18} strokeWidth={2.2} />
      </View>
      <View style={s.actionBody}>
        <Text style={s.actionTitle} numberOfLines={1}>{title}</Text>
        {subtitle ? (
          <Text style={s.actionSub} numberOfLines={1}>{subtitle}</Text>
        ) : null}
      </View>
      {right ?? <ChevronRight color={p.outline} size={18} />}
    </Pressable>
  );
}

export function EmptyState({
  Icon,
  title,
  body,
  ctaLabel,
  onCta,
}: {
  Icon: ComponentType<{ color?: string; size?: number; strokeWidth?: number }>;
  title: string;
  body: string;
  ctaLabel?: string;
  onCta?: () => void;
}) {
  return (
    <View style={s.empty}>
      <View style={s.emptyIcon}>
        <Icon color={p.primary} size={26} strokeWidth={2} />
      </View>
      <Text style={s.emptyTitle}>{title}</Text>
      <Text style={s.emptyBody}>{body}</Text>
      {ctaLabel && onCta ? (
        <PrimaryButton label={ctaLabel} onPress={onCta} style={{ marginTop: 6, paddingHorizontal: 24 }} />
      ) : null}
    </View>
  );
}

export function PrimaryButton({
  label,
  onPress,
  loading = false,
  disabled = false,
  tone = 'emerald',
  style,
}: {
  label: string;
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
  tone?: 'emerald' | 'amber' | 'danger';
  style?: StyleProp<ViewStyle>;
}) {
  const bg = tone === 'amber' ? '#B45309' : tone === 'danger' ? '#DC2626' : p.primary;
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [
        s.btnPrimary,
        { backgroundColor: bg },
        (disabled || loading) && s.btnDisabled,
        pressed && !disabled && !loading && s.pressed,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color="#FFFFFF" />
      ) : (
        <Text style={s.btnPrimaryText}>{label}</Text>
      )}
    </Pressable>
  );
}

export function SecondaryButton({
  label,
  onPress,
  disabled = false,
  style,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        s.btnSecondary,
        disabled && s.btnDisabled,
        pressed && !disabled && s.pressed,
        style,
      ]}
    >
      <Text style={s.btnSecondaryText}>{label}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  pressed: { opacity: 0.78, transform: [{ scale: 0.98 }] },
  card: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.lg,
    ...elevation.floating,
  },
  cardPad: { padding: spacing.lg },
  pill: {
    alignSelf: 'flex-start',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radii.full,
  },
  pillText: { fontFamily: fonts.bold, fontSize: 10.5, letterSpacing: 0.4 },
  metric: {
    flex: 1,
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.md,
    padding: 12,
    gap: 2,
    ...elevation.floating,
  },
  metricLabel: { fontFamily: fonts.bold, fontSize: 10.5, color: p.onSurfaceVariant, letterSpacing: 0.4, textTransform: 'uppercase' },
  metricValue: { fontFamily: fonts.extrabold, fontSize: 19, color: p.onBackground, fontVariant: ['tabular-nums'] },
  metricSub: { fontFamily: fonts.medium, fontSize: 11, color: p.onSurfaceVariant },
  sectionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 2 },
  sectionTitle: { fontFamily: fonts.bold, fontSize: 11, color: p.primary, letterSpacing: 0.9, textTransform: 'uppercase' },
  sectionAction: { fontFamily: fonts.semibold, fontSize: 12, color: p.primary },
  actionRow: { flexDirection: 'row', alignItems: 'center', minHeight: 58, paddingHorizontal: 14, gap: 12 },
  actionDivider: { borderBottomWidth: 1, borderBottomColor: '#EEF1EF' },
  actionIconBox: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: '#F3F6F4',
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionBody: { flex: 1, gap: 1 },
  actionTitle: { fontFamily: fonts.bold, fontSize: 14.5, color: p.onBackground },
  actionSub: { fontFamily: fonts.regular, fontSize: 12, color: p.onSurfaceVariant },
  empty: { alignItems: 'center', justifyContent: 'center', paddingVertical: 32, paddingHorizontal: 20, gap: 8 },
  emptyIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  emptyTitle: { fontFamily: fonts.bold, fontSize: 16.5, color: p.onBackground, textAlign: 'center' },
  emptyBody: { fontFamily: fonts.regular, fontSize: 13, color: p.onSurfaceVariant, textAlign: 'center', lineHeight: 19 },
  btnPrimary: {
    minHeight: 48,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
  },
  btnPrimaryText: { fontFamily: fonts.bold, color: '#FFFFFF', fontSize: 14.5 },
  btnSecondary: {
    minHeight: 46,
    borderRadius: radii.full,
    backgroundColor: '#F0F5F0',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
  },
  btnSecondaryText: { fontFamily: fonts.semibold, color: p.primary, fontSize: 14 },
  btnDisabled: { opacity: 0.45 },
});
