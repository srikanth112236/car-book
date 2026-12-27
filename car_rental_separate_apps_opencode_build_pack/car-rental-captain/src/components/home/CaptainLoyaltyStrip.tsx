import { Repeat, Star, Wallet } from 'lucide-react-native';
import { memo, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { formatInrPaise } from '../../../../wheelhouse-shared';
import { getCaptainFavouriteStats } from '../../api/favourites';
import { getCaptainUpcomingRecurring } from '../../api/recurring';
import { getCaptainTipSummary } from '../../api/tips';
import { fonts } from '../../theme/tokens';

/**
 * Compact 3-cell Captain Loyalty & Tips Strip:
 * - Saved By (anonymized favourite customer count)
 * - Today Tips (100% to Captain)
 * - Recurring (assigned active repeat commutes)
 */
export const CaptainLoyaltyStrip = memo(function CaptainLoyaltyStrip() {
  const [savedBy, setSavedBy] = useState(0);
  const [todayTipsPaise, setTodayTipsPaise] = useState(0);
  const [recurringCount, setRecurringCount] = useState(0);

  useEffect(() => {
    let active = true;
    void Promise.all([
      getCaptainFavouriteStats().catch(() => ({ savedByCount: 0 })),
      getCaptainTipSummary().catch(() => ({ totalTipsPaise: 0, todayTipsPaise: 0, tipCount: 0 })),
      getCaptainUpcomingRecurring().catch(() => ({ items: [] })),
    ]).then(([fav, tips, rec]) => {
      if (!active) return;
      setSavedBy(Number(fav?.savedByCount ?? 0));
      setTodayTipsPaise(Number(tips?.todayTipsPaise ?? 0));
      setRecurringCount(Array.isArray(rec?.items) ? rec.items.length : 0);
    });
    return () => {
      active = false;
    };
  }, []);

  return (
    <View style={s.row}>
      <View style={s.cell}>
        <Star color="#FBBF24" size={14} fill="#FBBF24" />
        <Text style={s.value}>{savedBy}</Text>
        <Text style={s.label}>Saved By</Text>
      </View>

      <View style={s.divider} />

      <View style={s.cell}>
        <Wallet color="#9FFDD3" size={14} strokeWidth={2.4} />
        <Text style={s.value}>{formatInrPaise(todayTipsPaise)}</Text>
        <Text style={s.label}>Today Tips</Text>
      </View>

      <View style={s.divider} />

      <View style={s.cell}>
        <Repeat color="#6EE7B7" size={14} strokeWidth={2.4} />
        <Text style={s.value}>{recurringCount}</Text>
        <Text style={s.label}>Recurring</Text>
      </View>
    </View>
  );
});

const s = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#04140E',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: 'rgba(159, 253, 211, 0.2)',
    paddingVertical: 12,
    paddingHorizontal: 10,
  },
  cell: {
    flex: 1,
    alignItems: 'center',
    gap: 3,
  },
  value: {
    fontFamily: fonts.extrabold,
    fontSize: 16,
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
  label: {
    fontFamily: fonts.semibold,
    fontSize: 10.5,
    color: 'rgba(218, 245, 232, 0.72)',
    letterSpacing: 0.3,
  },
  divider: {
    width: 1,
    height: 30,
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
});
