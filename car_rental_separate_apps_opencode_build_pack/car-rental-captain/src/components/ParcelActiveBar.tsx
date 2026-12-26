import { useQuery } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { router, usePathname } from 'expo-router';
import { ChevronDown, ChevronUp, Navigation } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../api/client';
import { useSession } from '../auth/SessionContext';
import { PARCEL_ASSETS } from './parcel/parcelTheme';
import { fonts, radii } from '../theme/tokens';

type ActiveParcelJob = {
  jobId?: string;
  id?: string;
  status?: string;
  packageSize?: string;
  pickupAddress?: string;
  dropAddress?: string;
};

/**
 * Sticky minimizable floating bar shown on Captain screens whenever a parcel job is active.
 */
export function ParcelActiveBar() {
  const { rider, ready } = useSession();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const [expanded, setExpanded] = useState(false);

  const hiddenRoute =
    !pathname ||
    pathname === '/' ||
    pathname.startsWith('/(auth)') ||
    pathname === '/delivery-job' ||
    pathname === '/active-ride';

  const enabled = Boolean(ready && rider && !hiddenRoute);

  const { data: job } = useQuery<ActiveParcelJob | null>({
    queryKey: ['captain-active-delivery'],
    enabled,
    refetchInterval: enabled ? 5_000 : false,
    queryFn: () => api<ActiveParcelJob>('/rider/jobs/active').catch(() => null),
  });

  const jobId = job?.jobId || job?.id || '';
  if (!enabled || !job || !jobId) return null;

  const statusLabel = String(job.status || 'active').replace(/_/g, ' ').toUpperCase();
  const onTabs =
    pathname.includes('/(tabs)') ||
    pathname === '/home' ||
    pathname === '/earnings' ||
    pathname === '/profile';
  const bottomOffset = (onTabs ? 68 : 12) + Math.max(insets.bottom, 6);

  return (
    <View style={[styles.wrap, { bottom: bottomOffset }]} pointerEvents="box-none">
      <View style={styles.bar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={expanded ? 'Minimize active parcel bar' : 'Expand active parcel bar'}
          onPress={() => setExpanded((prev) => !prev)}
          style={styles.headerRow}
        >
          <View style={styles.iconWrap}>
            <Image
              source={PARCEL_ASSETS.boxStack}
              style={{ width: 26, height: 26 }}
              contentFit="contain"
            />
          </View>
          <View style={styles.titleBlock}>
            <Text style={styles.kicker}>ACTIVE PARCEL · {statusLabel}</Text>
            <Text style={styles.subtitle} numberOfLines={1}>
              {job.dropAddress || job.pickupAddress || 'Tap to open handover'}
            </Text>
          </View>
          <View style={styles.chevronBtn}>
            {expanded ? (
              <ChevronDown color="#FFFFFF" size={16} strokeWidth={2.5} />
            ) : (
              <ChevronUp color="#FFFFFF" size={16} strokeWidth={2.5} />
            )}
          </View>
        </Pressable>

        {expanded ? (
          <View style={styles.details}>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setExpanded(false);
                router.push('/delivery-job');
              }}
              style={styles.openBtn}
            >
              <Navigation color="#FFFFFF" size={14} strokeWidth={2.5} />
              <Text style={styles.openBtnText}>Open Parcel Handover</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 88,
  },
  bar: {
    backgroundColor: '#111827',
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: '#EA580C',
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  iconWrap: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#EA580C',
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleBlock: {
    flex: 1,
    gap: 1,
  },
  kicker: {
    fontFamily: fonts.extrabold,
    fontSize: 10,
    color: '#FDBA74',
    letterSpacing: 0.6,
  },
  subtitle: {
    fontFamily: fonts.bold,
    fontSize: 13,
    color: '#FFFFFF',
  },
  chevronBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  details: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.14)',
  },
  openBtn: {
    height: 38,
    borderRadius: radii.md,
    backgroundColor: '#EA580C',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  openBtnText: {
    fontFamily: fonts.extrabold,
    fontSize: 13,
    color: '#FFFFFF',
  },
});
