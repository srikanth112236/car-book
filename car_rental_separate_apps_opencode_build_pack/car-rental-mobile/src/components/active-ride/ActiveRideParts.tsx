import {
  ArrowRight,
  ChevronRight,
  Clock,
  KeyRound,
  MapPin,
  MessageSquare,
  Phone,
  RotateCw,
  Send,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Star,
} from 'lucide-react-native';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { formatInrPaise } from '../../../../wheelhouse-shared';
import { colors, elevation, fonts, radii } from '../../theme/tokens';
import { FareBreakdownLink } from '../fare/FareSlabBreakdown';
import { RidePaymentSplitSummary } from '../fare/RidePaymentSplitSummary';
import type { CustomerPaymentSplitInput } from '../../lib/payment-split-view';

const p = colors.light;

const PROGRESS_LABELS = ['Captain', 'Pickup', 'On trip', 'Drop'] as const;

export function RideProgressBar({ step, total = 4 }: { step: number; total?: number }) {
  return (
    <View
      style={s.progressWrap}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 1, max: total, now: Math.min(total, step + 1) }}
    >
      <View style={s.progressTrack}>
        {Array.from({ length: total }).map((_, idx) => (
          <View
            key={idx}
            style={[
              s.progressSeg,
              idx <= step ? s.progressSegActive : s.progressSegIdle,
            ]}
          />
        ))}
      </View>
      <View style={s.progressLabels}>
        {PROGRESS_LABELS.slice(0, total).map((label, idx) => (
          <Text
            key={label}
            style={[s.progressLabel, idx <= step && s.progressLabelActive]}
            numberOfLines={1}
          >
            {label}
          </Text>
        ))}
      </View>
    </View>
  );
}

export function OtpPill({
  label,
  code,
  refreshing,
  onRefresh,
}: {
  label: string;
  code: string;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  return (
    <View style={s.otpRow}>
      <View style={s.otpMeta}>
        <KeyRound color={p.primary} size={14} strokeWidth={2.4} />
        <Text style={s.otpLabel}>{label}</Text>
      </View>

      <View style={s.otpRight}>
        <Text style={s.otpCode} selectable>
          {code.split('').join(' ')}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Generate new OTP"
          disabled={refreshing}
          onPress={onRefresh}
          hitSlop={10}
          style={({ pressed }) => [s.otpRefresh, pressed && s.pressed]}
        >
          <RotateCw color={p.primary} size={13} strokeWidth={2.4} />
        </Pressable>
      </View>
    </View>
  );
}

export function RoutePillHeader({
  pickup,
  drop,
}: {
  pickup: string;
  drop: string;
}) {
  return (
    <View style={s.routePill}>
      <View style={s.routeStop}>
        <View style={s.pickupRing}>
          <View style={s.pickupCore} />
        </View>
        <Text style={s.routeStopText} numberOfLines={1}>
          {pickup}
        </Text>
      </View>
      <View style={s.routeArrowCircle}>
        <ArrowRight color="#FFFFFF" size={12} strokeWidth={2.6} />
      </View>
      <View style={[s.routeStop, s.routeStopRight]}>
        <Text style={[s.routeStopText, { textAlign: 'right' }]} numberOfLines={1}>
          {drop}
        </Text>
        <MapPin color="#181D1A" size={14} strokeWidth={2.3} />
      </View>
    </View>
  );
}

export function TripMetricsRow({
  distanceText,
  timeText,
}: {
  distanceText: string;
  timeText: string;
}) {
  return (
    <View style={s.metricsRow}>
      <View style={s.metricPill}>
        <View style={s.metricIconWrap}>
          <MapPin color="#181D1A" size={15} strokeWidth={2.2} />
        </View>
        <View>
          <Text style={s.metricVal}>{distanceText}</Text>
          <Text style={s.metricLbl}>Distance</Text>
        </View>
      </View>
      <View style={s.metricPill}>
        <View style={s.metricIconWrap}>
          <Clock color="#181D1A" size={15} strokeWidth={2.2} />
        </View>
        <View>
          <Text style={s.metricVal}>{timeText}</Text>
          <Text style={s.metricLbl}>Time</Text>
        </View>
      </View>
    </View>
  );
}

export function QuickMessageBar({
  placeholder = 'Send message',
  onPress,
}: {
  placeholder?: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Send message to pilot"
      onPress={onPress}
      style={({ pressed }) => [s.msgBar, pressed && s.pressed]}
    >
      <Text style={s.msgPlaceholder}>{placeholder}</Text>
      <View style={s.msgSendBtn}>
        <Send color="#FEFFFE" size={14} strokeWidth={2.3} />
      </View>
    </Pressable>
  );
}

export function CaptainRow({
  initials,
  name,
  rating,
  identityVerified,
  vehicleLabel,
  plate,
}: {
  initials: string;
  name: string;
  rating?: number;
  identityVerified?: boolean;
  vehicleLabel: string;
  plate: string;
}) {
  return (
    <View style={s.captainRow}>
      <View style={s.avatar}>
        <Text style={s.avatarText}>{initials}</Text>
      </View>

      <View style={s.captainInfo}>
        <View style={s.captainNameLine}>
          <Text style={s.captainName} numberOfLines={1}>
            {name}
          </Text>
          {identityVerified === true ? (
            <View style={s.verifiedPill} accessibilityLabel="Verified Pilot">
              <ShieldCheck color="#047857" size={11} strokeWidth={2.6} />
              <Text style={s.verifiedText}>Verified Pilot</Text>
            </View>
          ) : null}
          {typeof rating === 'number' && rating > 0 ? (
            <View style={s.ratingPill}>
              <Star color="#B45309" size={10} fill="#B45309" />
              <Text style={s.ratingText}>{rating.toFixed(1)}</Text>
            </View>
          ) : null}
        </View>
        <Text style={s.vehicleMeta} numberOfLines={1}>
          {vehicleLabel}
        </Text>
      </View>

      <View style={s.plateChip}>
        <Text style={s.plateText}>{plate}</Text>
      </View>
    </View>
  );
}

export function ActionIconBar({
  onChat,
  onCall,
  onShare,
  onSos,
  chatBadgeCount = 0,
}: {
  onChat: () => void;
  onCall: () => void;
  onShare: () => void;
  onSos: () => void;
  chatBadgeCount?: number;
}) {
  const items = [
    { key: 'chat', label: 'Chat', Icon: MessageSquare, onPress: onChat, danger: false, badge: chatBadgeCount },
    { key: 'call', label: 'Call', Icon: Phone, onPress: onCall, danger: false, badge: 0 },
    { key: 'share', label: 'Share', Icon: Share2, onPress: onShare, danger: false, badge: 0 },
    { key: 'sos', label: 'SOS', Icon: ShieldAlert, onPress: onSos, danger: true, badge: 0 },
  ];

  return (
    <View style={s.actionBar}>
      {items.map(({ key, label, Icon, onPress, danger, badge }) => (
        <Pressable
          key={key}
          accessibilityRole="button"
          accessibilityLabel={badge > 0 ? `${label}, ${badge} new messages` : label}
          onPress={onPress}
          hitSlop={6}
          style={({ pressed }) => [s.actionItem, pressed && s.pressed]}
        >
          <View style={[s.actionCircle, danger && s.actionCircleDanger]}>
            <Icon
              color={danger ? '#DC2626' : p.primary}
              size={17}
              strokeWidth={2.3}
            />
            {badge > 0 ? (
              <View style={s.unreadBadge}>
                <Text style={s.unreadBadgeText}>{badge > 9 ? '9+' : badge}</Text>
              </View>
            ) : null}
          </View>
          <Text style={[s.actionText, danger && s.actionTextDanger]}>{label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function RouteFareTrigger({
  fareText,
  metaText,
  onPress,
}: {
  fareText: string;
  metaText: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="View ride and fare details"
      onPress={onPress}
      style={({ pressed }) => [s.fareTrigger, pressed && s.pressed]}
    >
      <View style={s.fareLeft}>
        <Text style={s.farePrice}>{fareText}</Text>
        <Text style={s.fareMeta} numberOfLines={1}>
          {metaText}
        </Text>
      </View>
      <View style={s.detailsPill}>
        <Text style={s.detailsText}>Details</Text>
        <ChevronRight color={p.primary} size={14} strokeWidth={2.6} />
      </View>
    </Pressable>
  );
}

export type RideDetailsData = {
  rideId: string;
  status: string;
  vehicleLabel: string;
  plate: string;
  distanceText: string;
  paymentText: string;
  pickupLabel: string;
  dropLabel: string;
  captainName: string;
  identityVerified?: boolean;
  rating?: number;
  vehicleModel?: string;
  lineItems?: { code?: string; label?: string; amountPaise?: number }[];
  fareBreakdown?: Record<string, any> | null;
  totalPaise: number;
  fareBeforeDiscountPaise?: number;
  discountPaise?: number;
  discountLabel?: string;
  fallbackFareRows: { label: string; amountPaise: number }[];
  paymentSplit?: CustomerPaymentSplitInput | null;
};

export function RideDetailsModal({
  visible,
  data,
  onClose,
}: {
  visible: boolean;
  data: RideDetailsData;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const rows =
    Array.isArray(data.lineItems) && data.lineItems.length > 0
      ? data.lineItems.map((i) => ({
          label: i.label || i.code || 'Charge',
          amountPaise: i.amountPaise ?? 0,
        }))
      : data.fallbackFareRows;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={s.backdrop}>
        <Pressable style={s.backdropTap} onPress={onClose} />
        <View style={[s.modalSheet, { paddingBottom: Math.max(insets.bottom, 20) }]}>
          <View style={s.grabber} />
          <View style={s.modalHeader}>
            <Text style={s.modalTitle}>Trip Details</Text>
            <Pressable accessibilityRole="button" onPress={onClose} hitSlop={8}>
              <Text style={s.modalClose}>Done</Text>
            </Pressable>
          </View>

          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={s.modalScroll}>
            <View style={s.modalGroup}>
              <Text style={s.groupLabel}>ROUTE</Text>
              <View style={s.routeItem}>
                <View style={[s.dot, { backgroundColor: p.primary }]} />
                <Text style={s.routeAddr}>{data.pickupLabel}</Text>
              </View>
              <View style={s.routeItem}>
                <View style={[s.dot, { backgroundColor: '#D97706' }]} />
                <Text style={s.routeAddr}>{data.dropLabel}</Text>
              </View>
            </View>

            <View style={s.modalDivider} />

            <View style={s.modalGroup}>
              <Text style={s.groupLabel}>OVERVIEW</Text>
              <DetailRow k="Ride ID" v={data.rideId} />
              <DetailRow k="Status" v={data.status} />
              <DetailRow k="Vehicle" v={`${data.vehicleLabel} · ${data.plate}`} />
              <DetailRow k="Distance / ETA" v={data.distanceText} />
              <DetailRow k="Payment" v={data.paymentText} />
            </View>

            <View style={s.modalDivider} />

            <View style={s.modalGroup}>
              <Text style={s.groupLabel}>CAPTAIN</Text>
              <DetailRow k="Name" v={data.captainName} />
              {data.identityVerified === true ? (
                <DetailRow k="Pilot status" v="Verified Pilot" />
              ) : null}
              {typeof data.rating === 'number' && data.rating > 0 ? (
                <DetailRow k="Rating" v={`★ ${data.rating.toFixed(1)}`} />
              ) : null}
              {data.vehicleModel ? <DetailRow k="Model" v={data.vehicleModel} /> : null}
            </View>

            <View style={s.modalDivider} />

            <View style={s.modalGroup}>
              <Text style={s.groupLabel}>FARE BREAKDOWN</Text>
              {data.paymentSplit ? (
                <RidePaymentSplitSummary
                  source={data.paymentSplit}
                  showDisclosure
                  style={{ marginBottom: 8 }}
                />
              ) : null}
              {rows.map((r, idx) => (
                <DetailRow key={`${r.label}-${idx}`} k={r.label} v={formatInrPaise(r.amountPaise)} />
              ))}
              {(data.discountPaise ?? 0) > 0 ? (
                <>
                  <DetailRow
                    k="Fare before discount"
                    v={formatInrPaise(data.fareBeforeDiscountPaise ?? data.totalPaise + (data.discountPaise ?? 0))}
                  />
                  <View style={s.discountRow}>
                    <Text style={s.discountKey} numberOfLines={2}>
                      {data.discountLabel || 'Ride discount'}
                    </Text>
                    <Text style={s.discountVal}>-{formatInrPaise(data.discountPaise ?? 0)}</Text>
                  </View>
                </>
              ) : null}
              <View style={s.totalRow}>
                <Text style={s.totalKey}>
                  {(data.discountPaise ?? 0) > 0 ? 'Total payable after discount' : 'Total locked fare'}
                </Text>
                <Text style={s.totalVal}>
                  {data.totalPaise > 0 ? formatInrPaise(data.totalPaise) : '-'}
                </Text>
              </View>
              <FareBreakdownLink
                fareBreakdown={data.fareBreakdown}
                totalPaise={data.totalPaise}
                discountPaise={data.discountPaise ?? 0}
                discountLabel={data.discountLabel}
                fallbackRows={rows}
              />
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function DetailRow({ k, v }: { k: string; v: string }) {
  return (
    <View style={s.detailRow}>
      <Text style={s.detailKey}>{k}</Text>
      <Text style={s.detailVal}>{v}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  pressed: { opacity: 0.72, transform: [{ scale: 0.96 }] },
  routePill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingVertical: 5,
    paddingHorizontal: 2,
    borderBottomWidth: 1,
    borderBottomColor: '#E6ECE8',
  },
  routeStop: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  routeStopRight: { justifyContent: 'flex-end' },
  pickupRing: {
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: '#005D42',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pickupCore: { width: 4, height: 4, borderRadius: 2, backgroundColor: '#005D42' },
  routeStopText: { fontFamily: fonts.bold, fontSize: 12, color: '#0E1A14', lineHeight: 15, flexShrink: 1 },
  routeArrowCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#0E1A14',
    alignItems: 'center',
    justifyContent: 'center',
  },
  metricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: '#E6ECE8',
    gap: 8,
  },
  metricPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 1,
    paddingHorizontal: 2,
  },
  metricIconWrap: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#EEF3F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  metricVal: { fontFamily: fonts.extrabold, fontSize: 12.5, color: '#0E1A14', fontVariant: ['tabular-nums'] },
  metricLbl: { fontFamily: fonts.semibold, fontSize: 10, color: '#46564E' },
  msgBar: {
    height: 44,
    borderRadius: 22,
    backgroundColor: '#EEF3F0',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 16,
    paddingRight: 5,
  },
  msgPlaceholder: { fontFamily: fonts.semibold, fontSize: 13, color: '#46564E' },
  msgSendBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#0E1A14',
    alignItems: 'center',
    justifyContent: 'center',
  },
  progressWrap: { gap: 5 },
  progressTrack: { flexDirection: 'row', gap: 5 },
  progressSeg: { flex: 1, height: 3, borderRadius: 2 },
  progressSegActive: { backgroundColor: p.primary },
  progressSegIdle: { backgroundColor: '#E5E7EB' },
  progressLabels: { flexDirection: 'row', justifyContent: 'space-between' },
  progressLabel: { fontFamily: fonts.semibold, fontSize: 9.5, color: '#6E7A73' },
  progressLabelActive: { color: p.primary, fontFamily: fonts.bold },
  otpRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#BFE0CE',
    borderRadius: radii.full,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  otpMeta: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  otpLabel: { fontSize: 11, fontWeight: '800', color: p.primary, letterSpacing: 0.5 },
  otpRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  otpCode: {
    fontSize: 16,
    fontWeight: '800',
    color: p.primary,
    fontVariant: ['tabular-nums'],
    letterSpacing: 1,
  },
  otpRefresh: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  captainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 2,
  },
  avatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#0E1A14',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontFamily: fonts.extrabold, color: '#FEFFFE', fontSize: 12.5, letterSpacing: 0.4 },
  captainInfo: { flex: 1, gap: 1 },
  captainNameLine: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 5 },
  verifiedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: radii.full,
  },
  verifiedText: { fontFamily: fonts.bold, fontSize: 9, color: '#047857', letterSpacing: 0.1 },
  captainName: { fontFamily: fonts.extrabold, fontSize: 14.5, color: '#0E1A14', flexShrink: 1, letterSpacing: -0.2 },
  ratingPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: radii.full,
  },
  ratingText: { fontFamily: fonts.extrabold, fontSize: 10, color: '#78350F', fontVariant: ['tabular-nums'] },
  vehicleMeta: { fontFamily: fonts.semibold, fontSize: 11.5, color: '#46564E' },
  plateChip: {
    backgroundColor: '#FEFCE8',
    borderRadius: 7,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderWidth: 1.5,
    borderColor: '#0E1A14',
  },
  plateText: { fontFamily: fonts.extrabold, fontSize: 11, color: '#0E1A14', letterSpacing: 0.5, fontVariant: ['tabular-nums'] },
  actionBar: { flexDirection: 'row', justifyContent: 'space-around', paddingVertical: 1 },
  actionItem: { alignItems: 'center', justifyContent: 'center', gap: 2, minWidth: 48, minHeight: 44 },
  actionCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#F3F6F4',
    borderWidth: 1,
    borderColor: '#E5ECE7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionCircleDanger: { backgroundColor: '#FEF2F2', borderColor: '#FECACA' },
  unreadBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#DC2626',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  unreadBadgeText: { fontFamily: fonts.extrabold, fontSize: 9, color: '#FFFFFF', fontVariant: ['tabular-nums'] },
  actionText: { fontFamily: fonts.bold, fontSize: 10.5, color: p.onSurface },
  actionTextDanger: { color: '#DC2626' },
  fareTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#EDF2EE',
  },
  fareLeft: { flex: 1, flexDirection: 'row', alignItems: 'baseline', gap: 6 },
  farePrice: { fontFamily: fonts.extrabold, fontSize: 15, color: p.onBackground, fontVariant: ['tabular-nums'] },
  fareMeta: { fontFamily: fonts.semibold, fontSize: 11, color: p.onSurfaceVariant, flexShrink: 1 },
  detailsPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radii.full,
  },
  detailsText: { fontSize: 11, fontWeight: '800', color: p.primary },
  backdrop: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.45)', justifyContent: 'flex-end' },
  backdropTap: { flex: 1 },
  modalSheet: {
    maxHeight: '78%',
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 8,
    ...elevation.floating,
  },
  grabber: {
    alignSelf: 'center',
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#D1D5DB',
    marginBottom: 10,
  },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingBottom: 12 },
  modalTitle: { fontSize: 18, fontWeight: '800', color: p.onBackground },
  modalClose: { fontSize: 14, fontWeight: '800', color: p.primary },
  modalScroll: { gap: 14, paddingBottom: 16 },
  modalGroup: { gap: 8 },
  modalDivider: { height: 1, backgroundColor: '#EEF1EF' },
  groupLabel: { fontSize: 10.5, fontWeight: '800', color: p.primary, letterSpacing: 0.9 },
  routeItem: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  routeAddr: { flex: 1, fontSize: 13.5, fontWeight: '600', color: p.onSurface },
  detailRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  detailKey: { fontSize: 13, color: p.onSurfaceVariant, fontWeight: '500' },
  detailVal: { fontSize: 13, color: p.onSurface, fontWeight: '700', flexShrink: 1, textAlign: 'right' },
  discountRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },
  discountKey: { flex: 1, fontSize: 12.5, color: '#047857', fontWeight: '700' },
  discountVal: { fontSize: 13, color: '#047857', fontWeight: '800', fontVariant: ['tabular-nums'] },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 10,
    marginTop: 4,
    borderTopWidth: 1,
    borderTopColor: '#EEF1EF',
  },
  totalKey: { fontSize: 14, fontWeight: '800', color: p.onBackground },
  totalVal: { fontSize: 17, fontWeight: '800', color: p.primary, fontVariant: ['tabular-nums'] },
});
