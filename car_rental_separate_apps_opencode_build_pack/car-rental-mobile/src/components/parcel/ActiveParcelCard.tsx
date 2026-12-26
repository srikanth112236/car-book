import { Image } from 'expo-image';
import { Check, MapPin, Package } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { formatInrPaise } from '../../../../wheelhouse-shared';
import {
  PARCEL_ASSETS,
  PARCEL_COLORS,
  PARCEL_RADIUS,
  PARCEL_SHADOWS,
} from './parcelTheme';

export type DeliveryBookingItem = {
  jobId?: string;
  id?: string;
  status: string;
  packageSize?: string;
  receiverName?: string;
  pickupAddress?: string;
  dropAddress?: string;
  totalPaise?: number;
  trackingUrl?: string;
  createdAt?: string;
};

function getProgressMeta(status: string): {
  step: 0 | 1 | 2;
  badgeLabel: string;
  stageLabel: string;
  isDone: boolean;
} {
  const s = (status || '').toLowerCase();
  if (s.includes('deliver') || s.includes('complet')) {
    return { step: 2, badgeLabel: 'Delivered', stageLabel: 'Done', isDone: true };
  }
  if (s.includes('transit') || s.includes('pick') || s.includes('dispatch') || s.includes('way')) {
    return { step: 1, badgeLabel: 'Transit', stageLabel: 'Sent', isDone: false };
  }
  if (s.includes('cancel')) {
    return { step: 0, badgeLabel: 'Cancelled', stageLabel: 'Closed', isDone: false };
  }
  return { step: 0, badgeLabel: 'Pending', stageLabel: 'Booked', isDone: false };
}

function shortId(raw: string): string {
  const clean = raw.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (clean.length <= 9) return clean || 'NEW';
  return clean.slice(-9);
}

type Props = {
  booking: DeliveryBookingItem;
  onPress: () => void;
};

export function ActiveParcelCard({ booking, onPress }: Props) {
  const rawId = booking.jobId || booking.id || '';
  const meta = getProgressMeta(booking.status);
  const sizeLabel = (booking.packageSize || 'small').toUpperCase();
  const title = booking.receiverName
    ? `${booking.receiverName} · ${sizeLabel}`
    : `Parcel · ${sizeLabel}`;
  const originText = booking.pickupAddress ? booking.pickupAddress.split(',')[0] : 'Pickup';
  const dropText = booking.dropAddress ? booking.dropAddress.split(',')[0] : 'Drop';

  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
    >
      <View style={styles.topRow}>
        <View style={styles.thumbWrap}>
          <Package color={PARCEL_COLORS.accent} size={20} strokeWidth={2.2} />
        </View>
        <View style={styles.metaCol}>
          <View style={styles.idRow}>
            <Text style={styles.idText} numberOfLines={1}>
              ID: {shortId(rawId)}
            </Text>
            <View
              style={[
                styles.statusPill,
                meta.isDone && styles.statusPillDone,
              ]}
            >
              <Text
                style={[
                  styles.statusText,
                  meta.isDone && styles.statusTextDone,
                ]}
              >
                {meta.badgeLabel}
              </Text>
            </View>
          </View>
          <Text style={styles.titleText} numberOfLines={1}>
            {title}
          </Text>
          {typeof booking.totalPaise === 'number' ? (
            <Text style={styles.fareText}>{formatInrPaise(booking.totalPaise)}</Text>
          ) : null}
        </View>
        <Image
          source={PARCEL_ASSETS.boxStack}
          style={styles.boxStack}
          contentFit="contain"
          transition={180}
        />
      </View>

      <View style={styles.timelineBlock}>
        <View style={styles.stageBubbleWrap}>
          <View
            style={[
              styles.stageBubble,
              meta.step === 0 && { alignSelf: 'flex-start' },
              meta.step === 1 && { alignSelf: 'center' },
              meta.step === 2 && { alignSelf: 'flex-end' },
            ]}
          >
            <Text style={styles.stageBubbleText}>{meta.stageLabel}</Text>
          </View>
        </View>

        <View style={styles.trackRow}>
          <View style={[styles.nodeFilled, { backgroundColor: PARCEL_COLORS.accent }]}>
            <Check color={PARCEL_COLORS.white} size={10} strokeWidth={3} />
          </View>

          <View
            style={[
              styles.line,
              meta.step >= 1 ? styles.lineSolid : styles.lineMuted,
            ]}
          />

          <View
            style={[
              styles.nodeRing,
              meta.step >= 1 && { borderColor: PARCEL_COLORS.accent },
            ]}
          >
            <View
              style={[
                styles.nodeInner,
                meta.step >= 1 && { backgroundColor: PARCEL_COLORS.accent },
              ]}
            />
          </View>

          <View
            style={[
              styles.line,
              meta.step >= 2 ? styles.lineSolid : styles.lineMuted,
            ]}
          />

          <View
            style={[
              styles.nodeRing,
              meta.step >= 2 && { borderColor: PARCEL_COLORS.obsidian },
            ]}
          >
            <View
              style={[
                styles.nodeInner,
                {
                  backgroundColor: meta.step >= 2
                    ? PARCEL_COLORS.obsidian
                    : PARCEL_COLORS.border,
                },
              ]}
            />
          </View>
        </View>

        <View style={styles.placeRow}>
          <View style={styles.placeItem}>
            <MapPin color={PARCEL_COLORS.textTertiary} size={11} strokeWidth={2.2} />
            <Text style={styles.placeText} numberOfLines={1}>
              {originText}
            </Text>
          </View>
          <Text style={styles.placeMid}>To</Text>
          <Text style={[styles.placeText, styles.placeRight]} numberOfLines={1}>
            {dropText}
          </Text>
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: PARCEL_COLORS.white,
    borderRadius: PARCEL_RADIUS.lg,
    padding: 14,
    gap: 12,
    borderWidth: 1,
    borderColor: PARCEL_COLORS.border,
    ...PARCEL_SHADOWS.card,
  },
  cardPressed: {
    opacity: 0.94,
    transform: [{ scale: 0.99 }],
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  thumbWrap: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: PARCEL_COLORS.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  metaCol: {
    flex: 1,
    gap: 2,
  },
  idRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  idText: {
    color: PARCEL_COLORS.textPrimary,
    fontSize: 13.5,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  statusPill: {
    backgroundColor: PARCEL_COLORS.surface,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: PARCEL_RADIUS.pill,
  },
  statusPillDone: {
    backgroundColor: PARCEL_COLORS.successSoft,
  },
  statusText: {
    color: PARCEL_COLORS.textSecondary,
    fontSize: 10,
    fontWeight: '700',
  },
  statusTextDone: {
    color: PARCEL_COLORS.success,
  },
  titleText: {
    color: PARCEL_COLORS.textSecondary,
    fontSize: 12.5,
    fontWeight: '600',
  },
  fareText: {
    color: PARCEL_COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  boxStack: {
    width: 58,
    height: 58,
  },
  timelineBlock: {
    gap: 6,
    paddingTop: 2,
  },
  stageBubbleWrap: {
    paddingHorizontal: 2,
  },
  stageBubble: {
    backgroundColor: PARCEL_COLORS.obsidian,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: PARCEL_RADIUS.pill,
  },
  stageBubbleText: {
    color: PARCEL_COLORS.white,
    fontSize: 10,
    fontWeight: '700',
  },
  trackRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  nodeFilled: {
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nodeRing: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: PARCEL_COLORS.border,
    backgroundColor: PARCEL_COLORS.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nodeInner: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: PARCEL_COLORS.border,
  },
  line: {
    flex: 1,
    height: 2,
    marginHorizontal: 4,
  },
  lineSolid: {
    backgroundColor: PARCEL_COLORS.obsidian,
  },
  lineMuted: {
    backgroundColor: PARCEL_COLORS.border,
  },
  placeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  placeItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    flex: 1,
  },
  placeText: {
    color: PARCEL_COLORS.textSecondary,
    fontSize: 11.5,
    fontWeight: '600',
  },
  placeMid: {
    color: PARCEL_COLORS.textTertiary,
    fontSize: 11,
    fontWeight: '600',
  },
  placeRight: {
    flex: 1,
    textAlign: 'right',
  },
});
