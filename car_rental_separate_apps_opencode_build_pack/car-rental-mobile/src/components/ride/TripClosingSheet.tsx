import * as Haptics from 'expo-haptics';
import { Check, Heart, Star, X } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { saveFavouriteCaptain } from '../../api/favourites';
import { TIP_PRESETS_PAISE, submitRideTip } from '../../api/tips';
import { formatInrPaise } from '../../../../wheelhouse-shared';
import { fonts, radii } from '../../theme/tokens';

const POSITIVE_TAGS = ['Safe Driving', 'Clean Cab', 'Polite', 'Fast Pickup'] as const;
const ISSUE_TAGS = ['Late Pickup', 'Route Issue', 'Cleanliness', 'Driving Safety'] as const;

export type TripClosingSheetProps = {
  rideId: string;
  riderId: string;
  captainName: string;
  vehicleClass?: string;
  progressPct?: number;
  etaMinutes?: number;
  onClose: () => void;
  onSubmitRating: (payload: {
    rating: number;
    tags: string[];
    comment?: string;
    tipPaise?: number;
    savedFavourite: boolean;
  }) => Promise<void> | void;
};

/**
 * Unified 80%-Trip Smart Rating, Tip (100% to Captain), and Save-Favourite Sheet.
 * Silk Horizon dark-luxury surface (#071612 + champagne #F6D28B + sage #A7E8CC).
 * Non-blocking: never covers the live map ETA or SOS control.
 */
export function TripClosingSheet({
  rideId,
  riderId,
  captainName,
  vehicleClass,
  progressPct,
  etaMinutes,
  onClose,
  onSubmitRating,
}: TripClosingSheetProps) {
  const [rating, setRating] = useState(0);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [tipPaise, setTipPaise] = useState<number>(0);
  const [customRupees, setCustomRupees] = useState('');
  const [showCustom, setShowCustom] = useState(false);
  const [saveFav, setSaveFav] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const firstName = useMemo(
    () => (captainName || 'Captain').trim().split(' ')[0],
    [captainName],
  );

  const isPositive = rating >= 4;
  const tagOptions = rating > 0 && rating <= 3 ? ISSUE_TAGS : POSITIVE_TAGS;

  const effectiveTipPaise = showCustom
    ? Math.max(0, Math.min(50000, Math.round(Number(customRupees || 0) * 100)))
    : tipPaise;

  const toggleTag = (tag: string) => {
    void Haptics.selectionAsync().catch(() => {});
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag],
    );
  };

  const handleSubmit = async () => {
    if (rating === 0 || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      if (effectiveTipPaise >= 1000) {
        await submitRideTip(rideId, {
          riderId,
          amountPaise: effectiveTipPaise,
          paymentMode: 'upi',
          idempotencyKey: `tip:${rideId}:${effectiveTipPaise}`,
        });
      }
      if (saveFav && isPositive) {
        await saveFavouriteCaptain(riderId, { riderName: captainName, vehicleClass });
      }
      await onSubmitRating({
        rating,
        tags: selectedTags,
        tipPaise: effectiveTipPaise >= 1000 ? effectiveTipPaise : undefined,
        savedFavourite: saveFav && isPositive,
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      setSubmitted(true);
      setTimeout(onClose, 900);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save feedback. Please retry.');
    } finally {
      setSubmitting(false);
    }
  };

  if (submitted) {
    return (
      <Animated.View entering={FadeInDown.duration(220)} style={s.sheet}>
        <View style={s.doneWrap}>
          <View style={s.doneIcon}>
            <Check color="#071612" size={24} strokeWidth={3} />
          </View>
          <Text style={s.doneTitle}>Thank you!</Text>
          <Text style={s.doneSub}>
            {effectiveTipPaise >= 1000
              ? `Feedback & ${formatInrPaise(effectiveTipPaise)} tip sent to ${firstName}.`
              : `Your feedback for ${firstName} is saved.`}
          </Text>
        </View>
      </Animated.View>
    );
  }

  return (
    <Animated.View entering={FadeInDown.duration(260)} style={s.sheet}>
      {/* Header Row */}
      <View style={s.header}>
        <View style={s.headerLeft}>
          {typeof progressPct === 'number' ? (
            <View style={s.progressChip}>
              <View style={s.liveDot} />
              <Text style={s.progressText}>
                {typeof etaMinutes === 'number' ? `${etaMinutes} min · ` : ''}
                {Math.min(100, Math.round(progressPct))}% done
              </Text>
            </View>
          ) : null}
          <Text style={s.title}>How’s your ride with {firstName}?</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Dismiss" onPress={onClose} hitSlop={10} style={s.closeBtn}>
          <X color="#E9F5EE" size={18} strokeWidth={2.4} />
        </Pressable>
      </View>

      {/* 5-Star Rating Row */}
      <View style={s.starsRow}>
        {[1, 2, 3, 4, 5].map((n) => {
          const active = n <= rating;
          return (
            <Pressable
              key={n}
              accessibilityRole="button"
              accessibilityLabel={`Rate ${n} stars`}
              hitSlop={6}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => {});
                setRating(n);
                setSelectedTags([]);
              }}
              style={[s.starBtn, active && s.starBtnActive]}
            >
              <Star
                color={active ? '#F6D28B' : 'rgba(255,255,255,0.34)'}
                fill={active ? '#F6D28B' : 'transparent'}
                size={24}
                strokeWidth={2}
              />
            </Pressable>
          );
        })}
      </View>

      {/* Dynamic Praise / Issue Tags */}
      {rating > 0 ? (
        <View style={s.tagsWrap}>
          {tagOptions.map((tag) => {
            const active = selectedTags.includes(tag);
            return (
              <Pressable
                key={tag}
                accessibilityRole="button"
                onPress={() => toggleTag(tag)}
                style={[s.tagChip, active && (isPositive ? s.tagActiveGood : s.tagActiveIssue)]}
              >
                <Text style={[s.tagText, active && s.tagTextActive]}>{tag}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {/* Optional Tip Section (100% to Captain) */}
      <View style={s.tipSection}>
        <View style={s.tipHeader}>
          <Text style={s.tipLabel}>Add a tip for {firstName}?</Text>
          <Text style={s.tipTrust}>100% to Captain</Text>
        </View>

        <View style={s.tipRow}>
          {TIP_PRESETS_PAISE.map((amt) => {
            const active = !showCustom && tipPaise === amt;
            return (
              <Pressable
                key={amt}
                accessibilityRole="button"
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => {});
                  setShowCustom(false);
                  setTipPaise((prev) => (prev === amt ? 0 : amt));
                }}
                style={[s.tipChip, active && s.tipChipActive]}
              >
                <Text style={[s.tipChipText, active && s.tipChipTextActive]}>
                  ₹{amt / 100}
                </Text>
              </Pressable>
            );
          })}
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void Haptics.selectionAsync().catch(() => {});
              setShowCustom((v) => !v);
              setTipPaise(0);
            }}
            style={[s.tipChip, showCustom && s.tipChipActive]}
          >
            <Text style={[s.tipChipText, showCustom && s.tipChipTextActive]}>Custom</Text>
          </Pressable>
        </View>

        {showCustom ? (
          <TextInput
            keyboardType="number-pad"
            maxLength={3}
            value={customRupees}
            onChangeText={(val) => setCustomRupees(val.replace(/\D/g, ''))}
            placeholder="Enter ₹10 – ₹500"
            placeholderTextColor="rgba(255,255,255,0.38)"
            style={s.customInput}
          />
        ) : null}
      </View>

      {/* Save as Favourite Captain Toggle (only highlighted for 4-5★) */}
      {isPositive ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            void Haptics.selectionAsync().catch(() => {});
            setSaveFav((prev) => !prev);
          }}
          style={[s.favBtn, saveFav && s.favBtnActive]}
        >
          <Heart
            color={saveFav ? '#071612' : '#F6D28B'}
            fill={saveFav ? '#071612' : 'transparent'}
            size={15}
            strokeWidth={2.4}
          />
          <Text style={[s.favText, saveFav && s.favTextActive]}>
            {saveFav ? `Saved ${firstName} as Favourite` : `Save ${firstName} as Favourite Captain`}
          </Text>
        </Pressable>
      ) : null}

      {error ? <Text style={s.errorText}>{error}</Text> : null}

      {/* Primary Submit CTA */}
      <Pressable
        accessibilityRole="button"
        disabled={rating === 0 || submitting}
        onPress={() => void handleSubmit()}
        style={[s.cta, (rating === 0 || submitting) && s.ctaDisabled]}
      >
        {submitting ? (
          <ActivityIndicator color="#071612" size="small" />
        ) : (
          <Text style={s.ctaText}>
            {effectiveTipPaise >= 1000
              ? `Send Rating · ${formatInrPaise(effectiveTipPaise)} Tip`
              : 'Send Feedback'}
          </Text>
        )}
      </Pressable>
    </Animated.View>
  );
}

const s = StyleSheet.create({
  sheet: {
    backgroundColor: '#071612',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderWidth: 1,
    borderColor: 'rgba(167, 232, 204, 0.22)',
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 24,
    gap: 14,
  },
  header: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 },
  headerLeft: { flex: 1, gap: 6 },
  progressChip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radii.full,
    backgroundColor: 'rgba(167, 232, 204, 0.14)',
  },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#A7E8CC' },
  progressText: { fontFamily: fonts.bold, fontSize: 10.5, color: '#A7E8CC', letterSpacing: 0.4 },
  title: { fontFamily: fonts.extrabold, fontSize: 20, color: '#FFFFFF', letterSpacing: -0.4 },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  starsRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  starBtn: {
    flex: 1,
    height: 46,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    backgroundColor: 'rgba(255,255,255,0.04)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  starBtnActive: {
    borderColor: 'rgba(246, 210, 139, 0.5)',
    backgroundColor: 'rgba(246, 210, 139, 0.12)',
  },
  tagsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tagChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    backgroundColor: 'rgba(255,255,255,0.05)',
  },
  tagActiveGood: { backgroundColor: '#A7E8CC', borderColor: '#A7E8CC' },
  tagActiveIssue: { backgroundColor: '#FCA5A5', borderColor: '#FCA5A5' },
  tagText: { fontFamily: fonts.semibold, fontSize: 12, color: '#E9F5EE' },
  tagTextActive: { color: '#071612', fontFamily: fonts.bold },
  tipSection: { gap: 8 },
  tipHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  tipLabel: { fontFamily: fonts.bold, fontSize: 13, color: '#FFFFFF' },
  tipTrust: { fontFamily: fonts.bold, fontSize: 10.5, color: '#A7E8CC', letterSpacing: 0.4 },
  tipRow: { flexDirection: 'row', gap: 7 },
  tipChip: {
    flex: 1,
    height: 38,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    backgroundColor: 'rgba(255,255,255,0.05)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tipChipActive: { backgroundColor: '#F6D28B', borderColor: '#F6D28B' },
  tipChipText: { fontFamily: fonts.bold, fontSize: 12, color: '#FFFFFF' },
  tipChipTextActive: { color: '#071612' },
  customInput: {
    height: 42,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: 'rgba(246, 210, 139, 0.42)',
    backgroundColor: 'rgba(255,255,255,0.06)',
    paddingHorizontal: 12,
    fontFamily: fonts.bold,
    fontSize: 14,
    color: '#FFFFFF',
  },
  favBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 42,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(246, 210, 139, 0.36)',
    backgroundColor: 'rgba(246, 210, 139, 0.08)',
  },
  favBtnActive: { backgroundColor: '#F6D28B', borderColor: '#F6D28B' },
  favText: { fontFamily: fonts.bold, fontSize: 12.5, color: '#F6D28B' },
  favTextActive: { color: '#071612' },
  errorText: { fontFamily: fonts.semibold, fontSize: 12, color: '#FCA5A5', textAlign: 'center' },
  cta: {
    height: 48,
    borderRadius: 14,
    backgroundColor: '#A7E8CC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaDisabled: { opacity: 0.42 },
  ctaText: { fontFamily: fonts.extrabold, fontSize: 15, color: '#071612' },
  doneWrap: { alignItems: 'center', gap: 10, paddingVertical: 18 },
  doneIcon: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: '#A7E8CC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  doneTitle: { fontFamily: fonts.extrabold, fontSize: 20, color: '#FFFFFF' },
  doneSub: { fontFamily: fonts.medium, fontSize: 13, color: 'rgba(233, 245, 238, 0.78)', textAlign: 'center' },
});
