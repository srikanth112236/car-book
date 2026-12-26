import { FlashList } from '@shopify/flash-list';
import * as Crypto from 'expo-crypto';
import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import { router, useLocalSearchParams } from 'expo-router';
import {
  ArrowRight,
  ArrowUpDown,
  ChevronLeft,
  Clock,
  Crosshair,
  MapPin,
  Plus,
  X,
} from 'lucide-react-native';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, { FadeInDown, FadeInUp } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { SuggestionSkeletonList } from '../../components/Skeleton';
import { NEARBY_515122_PLACES } from '../../data/nearby515122Places';
import {
  formatDistanceKm,
  haversineKm,
  loadRecentPlaces,
  resolvePlaceDetails,
  reverseGeocodePoint,
  saveRecentPlace,
  searchPlacesLive,
  type PlacePoint,
  type PlaceSuggestion,
} from '../../lib/places';
import { colors, elevation, fonts, radii, spacing } from '../../theme/tokens';
import { useI18n } from '../../lib/i18n';

const DEFAULT_LAT = 14.011867;
const DEFAULT_LNG = 77.6026581;

export default function LocationPickerScreen() {
  const { t } = useI18n();
  const params = useLocalSearchParams<{
    focus?: 'pickup' | 'drop';
    pickupLat?: string;
    pickupLng?: string;
    pickupLabel?: string;
    dropLat?: string;
    dropLng?: string;
    dropLabel?: string;
    vehicleClass?: string;
    returnTo?: string;
    stopsJson?: string;
    stopSlot?: string;
    scheduledAt?: string;
    rentalPackageCode?: string;
  }>();

  const pickupInputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const dropInputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const sessionTokenRef = useRef<string>(Crypto.randomUUID());

  const [activeField, setActiveField] = useState<'pickup' | 'drop'>(
    params.focus === 'pickup' ? 'pickup' : 'drop',
  );
  const [pickup, setPickup] = useState<PlacePoint | null>(
    params.pickupLat && params.pickupLng
      ? {
          lat: Number(params.pickupLat),
          lng: Number(params.pickupLng),
          label: params.pickupLabel || 'Current location',
        }
      : null,
  );
  const [drop, setDrop] = useState<PlacePoint | null>(
    params.dropLat && params.dropLng
      ? {
          lat: Number(params.dropLat),
          lng: Number(params.dropLng),
          label: params.dropLabel || 'Selected destination',
        }
      : null,
  );

  const [pickupText, setPickupText] = useState(params.pickupLabel || '');
  const [dropText, setDropText] = useState(params.dropLabel || '');
  const [gpsBias, setGpsBias] = useState<{ lat: number; lng: number }>({
    lat: Number(params.pickupLat) || DEFAULT_LAT,
    lng: Number(params.pickupLng) || DEFAULT_LNG,
  });

  const [recents, setRecents] = useState<PlaceSuggestion[]>([]);
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [searching, setSearching] = useState(false);
  const [locatingGps, setLocatingGps] = useState(false);

  useEffect(() => {
    void loadRecentPlaces().then(setRecents);
    let mounted = true;
    Location.getForegroundPermissionsAsync()
      .then(async (perm) => {
        if (perm.status !== 'granted' || !mounted) return;
        const pos = await Location.getLastKnownPositionAsync().catch(() => null);
        if (pos && mounted) {
          setGpsBias({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        }
      })
      .catch(() => undefined);
    return () => {
      mounted = false;
    };
  }, []);

  // Auto-focus the requested input once mounted.
  useEffect(() => {
    const t = setTimeout(() => {
      if (params.focus === 'pickup') pickupInputRef.current?.focus();
      else dropInputRef.current?.focus();
    }, 150);
    return () => clearTimeout(t);
  }, [params.focus]);

  // Debounced live autocomplete returning up to 10 India-scoped results.
  const activeQuery = activeField === 'pickup' ? pickupText : dropText;
  useEffect(() => {
    const trimmed = activeQuery.trim();
    if (trimmed.length < 2) {
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSearching(true);
      const rows = await searchPlacesLive(trimmed, {
        nearLat: gpsBias.lat,
        nearLng: gpsBias.lng,
        signal: controller.signal,
        limit: 10,
        sessionToken: sessionTokenRef.current,
      });
      if (!controller.signal.aborted) {
        setSuggestions(rows);
        setSearching(false);
      }
    }, 250);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [activeQuery, gpsBias.lat, gpsBias.lng]);

  const navigateToConfirm = (nextPickup: PlacePoint, nextDrop: PlacePoint) => {
    if (params.returnTo === '/parcel/send') {
      router.replace({
        pathname: '/parcel/send',
        params: {
          pickupLat: String(nextPickup.lat),
          pickupLng: String(nextPickup.lng),
          pickupLabel: nextPickup.label,
          dropLat: String(nextDrop.lat),
          dropLng: String(nextDrop.lng),
          dropLabel: nextDrop.label,
        },
      });
      return;
    }
    if (params.returnTo === '/ride/rentals') {
      const isDropFocus = params.focus === 'drop';
      router.replace({
        pathname: '/ride/rentals',
        params: {
          pickupLat: String(nextPickup.lat),
          pickupLng: String(nextPickup.lng),
          pickupLabel: nextPickup.label,
          ...(isDropFocus || params.dropLat
            ? {
                dropLat: String(nextDrop.lat),
                dropLng: String(nextDrop.lng),
                dropLabel: nextDrop.label,
              }
            : {}),
          ...(params.vehicleClass ? { vehicleClass: params.vehicleClass } : {}),
          ...(params.rentalPackageCode ? { rentalPackageCode: params.rentalPackageCode } : {}),
        },
      });
      return;
    }
    if (params.returnTo === '/ride/scheduled') {
      router.replace({
        pathname: '/ride/scheduled',
        params: {
          pickupLat: String(nextPickup.lat),
          pickupLng: String(nextPickup.lng),
          pickupLabel: nextPickup.label,
          dropLat: String(nextDrop.lat),
          dropLng: String(nextDrop.lng),
          dropLabel: nextDrop.label,
          ...(params.stopsJson ? { stopsJson: params.stopsJson } : {}),
          ...(params.scheduledAt ? { scheduledAt: params.scheduledAt } : {}),
        },
      });
      return;
    }
    router.replace({
      pathname: '/ride/confirm',
      params: {
        pickupLat: String(nextPickup.lat),
        pickupLng: String(nextPickup.lng),
        pickupLabel: nextPickup.label,
        dropLat: String(nextDrop.lat),
        dropLng: String(nextDrop.lng),
        dropLabel: nextDrop.label,
        ...(params.vehicleClass ? { vehicleClass: params.vehicleClass } : {}),
      },
    });
  };

  const applySelection = async (item: PlaceSuggestion) => {
    const point = await resolvePlaceDetails(item, sessionTokenRef.current);
    // Reset session token after selection so next search starts a fresh Google Places session.
    sessionTokenRef.current = Crypto.randomUUID();
    if (!point) return;

    const savedItem: PlaceSuggestion = {
      ...item,
      lat: point.lat,
      lng: point.lng,
      title: point.label,
      subtitle: point.subtitle || item.subtitle,
    };
    void saveRecentPlace(savedItem);
    setRecents((prev) => [
      savedItem,
      ...prev.filter((r) => r.id !== savedItem.id && r.title !== savedItem.title),
    ].slice(0, 6));

    if (params.returnTo === '/parcel/send') {
      const isDropFocus = params.focus === 'drop';
      router.replace({
        pathname: '/parcel/send',
        params: {
          ...(isDropFocus && params.pickupLat
            ? {
                pickupLat: params.pickupLat,
                pickupLng: params.pickupLng,
                pickupLabel: params.pickupLabel,
                dropLat: String(point.lat),
                dropLng: String(point.lng),
                dropLabel: point.label,
              }
            : {
                pickupLat: String(point.lat),
                pickupLng: String(point.lng),
                pickupLabel: point.label,
                ...(params.dropLat
                  ? {
                      dropLat: params.dropLat,
                      dropLng: params.dropLng,
                      dropLabel: params.dropLabel,
                    }
                  : {}),
              }),
        },
      });
      return;
    }
    if (params.returnTo === '/ride/rentals') {
      const isDropFocus = params.focus === 'drop';
      router.replace({
        pathname: '/ride/rentals',
        params: {
          ...(isDropFocus && params.pickupLat
            ? {
                pickupLat: params.pickupLat,
                pickupLng: params.pickupLng,
                pickupLabel: params.pickupLabel,
                dropLat: String(point.lat),
                dropLng: String(point.lng),
                dropLabel: point.label,
              }
            : {
                pickupLat: String(point.lat),
                pickupLng: String(point.lng),
                pickupLabel: point.label,
                ...(params.dropLat
                  ? {
                      dropLat: params.dropLat,
                      dropLng: params.dropLng,
                      dropLabel: params.dropLabel,
                    }
                  : {}),
              }),
          ...(params.vehicleClass ? { vehicleClass: params.vehicleClass } : {}),
          ...(params.rentalPackageCode ? { rentalPackageCode: params.rentalPackageCode } : {}),
        },
      });
      return;
    }
    if (params.returnTo === '/ride/scheduled' && params.stopSlot) {
      let existing: { id?: string; label: string; lat: number; lng: number }[] = [];
      try {
        const parsed = params.stopsJson ? JSON.parse(params.stopsJson) : [];
        if (Array.isArray(parsed)) existing = parsed;
      } catch {
        existing = [];
      }
      const nextStop = { id: `st_${Crypto.randomUUID()}`, label: point.label, lat: point.lat, lng: point.lng };
      const slotIdx = Number(params.stopSlot);
      if (params.stopSlot === 'new' || !Number.isInteger(slotIdx) || slotIdx < 0) {
        if (existing.length < 3) existing = [...existing, nextStop];
      } else if (slotIdx < existing.length) {
        existing = existing.map((s, i) => (i === slotIdx ? nextStop : s));
      }
      router.replace({
        pathname: '/ride/scheduled',
        params: {
          ...(params.pickupLat ? { pickupLat: params.pickupLat } : {}),
          ...(params.pickupLng ? { pickupLng: params.pickupLng } : {}),
          ...(params.pickupLabel ? { pickupLabel: params.pickupLabel } : {}),
          ...(params.dropLat ? { dropLat: params.dropLat } : {}),
          ...(params.dropLng ? { dropLng: params.dropLng } : {}),
          ...(params.dropLabel ? { dropLabel: params.dropLabel } : {}),
          stopsJson: JSON.stringify(existing.slice(0, 3)),
          ...(params.scheduledAt ? { scheduledAt: params.scheduledAt } : {}),
        },
      });
      return;
    }

    if (activeField === 'pickup') {
      setPickup(point);
      setPickupText(item.title);
      setSuggestions([]);
      if (drop) {
        navigateToConfirm(point, drop);
      } else {
        setActiveField('drop');
        dropInputRef.current?.focus();
      }
    } else {
      setDrop(point);
      setDropText(item.title);
      setSuggestions([]);
      if (pickup) {
        navigateToConfirm(pickup, point);
      } else {
        setActiveField('pickup');
        pickupInputRef.current?.focus();
      }
    }
  };

  const pickCurrentLocation = async () => {
    setLocatingGps(true);
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== 'granted') return;
      const pos = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      const lat = pos.coords.latitude;
      const lng = pos.coords.longitude;
      setGpsBias({ lat, lng });
      const addr = await reverseGeocodePoint(lat, lng);
      const point: PlacePoint = {
        lat,
        lng,
        label: addr.title,
        subtitle: addr.subtitle,
      };
      if (params.returnTo === '/parcel/send') {
        const isDropFocus = params.focus === 'drop';
        router.replace({
          pathname: '/parcel/send',
          params: {
            ...(isDropFocus && params.pickupLat
              ? {
                  pickupLat: params.pickupLat,
                  pickupLng: params.pickupLng,
                  pickupLabel: params.pickupLabel,
                  dropLat: String(point.lat),
                  dropLng: String(point.lng),
                  dropLabel: point.label,
                }
              : {
                  pickupLat: String(point.lat),
                  pickupLng: String(point.lng),
                  pickupLabel: point.label,
                  ...(params.dropLat
                    ? {
                        dropLat: params.dropLat,
                        dropLng: params.dropLng,
                        dropLabel: params.dropLabel,
                      }
                    : {}),
                }),
          },
        });
        return;
      }
      if (params.returnTo === '/ride/rentals') {
      const isDropFocus = params.focus === 'drop';
      router.replace({
        pathname: '/ride/rentals',
        params: {
          ...(isDropFocus && params.pickupLat
            ? {
                pickupLat: params.pickupLat,
                pickupLng: params.pickupLng,
                pickupLabel: params.pickupLabel,
                dropLat: String(point.lat),
                dropLng: String(point.lng),
                dropLabel: point.label,
              }
            : {
                pickupLat: String(point.lat),
                pickupLng: String(point.lng),
                pickupLabel: point.label,
                ...(params.dropLat
                  ? {
                      dropLat: params.dropLat,
                      dropLng: params.dropLng,
                      dropLabel: params.dropLabel,
                    }
                  : {}),
              }),
          ...(params.vehicleClass ? { vehicleClass: params.vehicleClass } : {}),
          ...(params.rentalPackageCode ? { rentalPackageCode: params.rentalPackageCode } : {}),
        },
      });
      return;
    }
    if (params.returnTo === '/ride/scheduled' && params.stopSlot) {
      let existing: { id?: string; label: string; lat: number; lng: number }[] = [];
      try {
        const parsed = params.stopsJson ? JSON.parse(params.stopsJson) : [];
        if (Array.isArray(parsed)) existing = parsed;
      } catch {
        existing = [];
      }
      const nextStop = { id: `st_${Crypto.randomUUID()}`, label: point.label, lat: point.lat, lng: point.lng };
      const slotIdx = Number(params.stopSlot);
      if (params.stopSlot === 'new' || !Number.isInteger(slotIdx) || slotIdx < 0) {
        if (existing.length < 3) existing = [...existing, nextStop];
      } else if (slotIdx < existing.length) {
        existing = existing.map((s, i) => (i === slotIdx ? nextStop : s));
      }
      router.replace({
        pathname: '/ride/scheduled',
        params: {
          ...(params.pickupLat ? { pickupLat: params.pickupLat } : {}),
          ...(params.pickupLng ? { pickupLng: params.pickupLng } : {}),
          ...(params.pickupLabel ? { pickupLabel: params.pickupLabel } : {}),
          ...(params.dropLat ? { dropLat: params.dropLat } : {}),
          ...(params.dropLng ? { dropLng: params.dropLng } : {}),
          ...(params.dropLabel ? { dropLabel: params.dropLabel } : {}),
          stopsJson: JSON.stringify(existing.slice(0, 3)),
          ...(params.scheduledAt ? { scheduledAt: params.scheduledAt } : {}),
        },
      });
      return;
    }

    if (activeField === 'pickup') {
        setPickup(point);
        setPickupText(addr.title);
        setSuggestions([]);
        if (drop) navigateToConfirm(point, drop);
        else {
          setActiveField('drop');
          dropInputRef.current?.focus();
        }
      } else {
        setDrop(point);
        setDropText(addr.title);
        setSuggestions([]);
        if (pickup) navigateToConfirm(pickup, point);
      }
    } finally {
      setLocatingGps(false);
    }
  };

  const openPinPicker = (field: 'pickup' | 'drop') => {
    const base = field === 'pickup' ? pickup : drop;
    router.push({
      pathname: '/ride/pin-picker',
      params: {
        field,
        lat: String(base?.lat ?? gpsBias.lat),
        lng: String(base?.lng ?? gpsBias.lng),
        pickupLat: pickup ? String(pickup.lat) : '',
        pickupLng: pickup ? String(pickup.lng) : '',
        pickupLabel: pickup?.label || '',
        dropLat: drop ? String(drop.lat) : '',
        dropLng: drop ? String(drop.lng) : '',
        dropLabel: drop?.label || '',
        ...(params.returnTo ? { returnTo: params.returnTo } : {}),
        ...(params.rentalPackageCode ? { rentalPackageCode: params.rentalPackageCode } : {}),
        ...(params.vehicleClass ? { vehicleClass: params.vehicleClass } : {}),
      },
    });
  };

  const swapLocations = () => {
    const nextPickup = drop;
    const nextDrop = pickup;
    setPickup(nextPickup);
    setDrop(nextDrop);
    setPickupText(dropText);
    setDropText(pickupText);
  };

  const showRecents = activeQuery.trim().length < 2;
  const nearbyRows: PlaceSuggestion[] = NEARBY_515122_PLACES.map((item) => ({
    ...item,
    distanceKm: haversineKm(gpsBias.lat, gpsBias.lng, item.lat, item.lng),
  }))
    .sort((a, b) => (a.distanceKm ?? 999) - (b.distanceKm ?? 999))
    .slice(0, 25);
  const seenIds = new Set(recents.map((r) => r.id));
  const defaultRows = [
    ...recents,
    ...nearbyRows.filter((n) => !seenIds.has(n.id)),
  ];
  const displayRows = showRecents ? defaultRows : suggestions;

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        {/* Header */}
        <Animated.View entering={FadeInDown.duration(240)} style={styles.header}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/home'))}
            style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
          >
            <ChevronLeft color={p.onBackground} size={24} strokeWidth={2.4} />
          </Pressable>
          <Text style={styles.headerTitle}>
            {activeField === 'pickup' ? 'Set Pickup' : 'Drop Location'}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Add intermediate stop"
            onPress={() => router.push('/ride/scheduled')}
            style={({ pressed }) => [styles.addStopBtn, pressed && styles.pressed]}
          >
            <Plus color={p.onSecondaryContainer} size={14} strokeWidth={2.5} />
            <Text style={styles.addStopText}>{t('stopLabel')}</Text>
          </Pressable>
        </Animated.View>

        {/* Dual Stacked Inputs (Rapido timeline style) */}
        <Animated.View entering={FadeInDown.delay(60).duration(260)} style={styles.inputsCard}>
          <View style={styles.timelineCol}>
            <View style={styles.pickupDot} />
            <View style={styles.timelineLine} />
            <View style={styles.dropSquare} />
          </View>

          <View style={styles.fieldsCol}>
            <View style={[styles.inputBox, activeField === 'pickup' && styles.inputBoxActive]}>
              <TextInput
                ref={pickupInputRef}
                accessibilityLabel="Pickup location input"
                value={pickupText}
                onFocus={() => setActiveField('pickup')}
                onChangeText={(t) => {
                  setActiveField('pickup');
                  setPickupText(t);
                  if (t.trim().length === 0) setPickup(null);
                  if (t.trim().length < 2) {
                    setSuggestions([]);
                    setSearching(false);
                  } else {
                    setSearching(true);
                  }
                }}
                placeholder="Enter pickup location"
                placeholderTextColor={p.outline}
                style={styles.textInput}
                returnKeyType="search"
              />
              {pickupText.length > 0 && activeField === 'pickup' ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Clear pickup"
                  onPress={() => {
                    setPickupText('');
                    setPickup(null);
                    setSuggestions([]);
                    setSearching(false);
                  }}
                  style={styles.inlineIconBtn}
                >
                  <X color={p.onSurfaceVariant} size={16} />
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Pick pickup on map"
                onPress={() => openPinPicker('pickup')}
                style={styles.inlineIconBtn}
              >
                <MapPin color={p.primary} size={16} />
              </Pressable>
            </View>

            <View style={[styles.inputBox, activeField === 'drop' && styles.inputBoxActive]}>
              <TextInput
                ref={dropInputRef}
                accessibilityLabel="Drop location input"
                value={dropText}
                onFocus={() => setActiveField('drop')}
                onChangeText={(t) => {
                  setActiveField('drop');
                  setDropText(t);
                  if (t.trim().length === 0) setDrop(null);
                  if (t.trim().length < 2) {
                    setSuggestions([]);
                    setSearching(false);
                  } else {
                    setSearching(true);
                  }
                }}
                placeholder="Where are you going?"
                placeholderTextColor={p.outline}
                style={styles.textInput}
                returnKeyType="search"
              />
              {dropText.length > 0 && activeField === 'drop' ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Clear drop"
                  onPress={() => {
                    setDropText('');
                    setDrop(null);
                    setSuggestions([]);
                    setSearching(false);
                  }}
                  style={styles.inlineIconBtn}
                >
                  <X color={p.onSurfaceVariant} size={16} />
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Pick drop on map"
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  openPinPicker('drop');
                }}
                style={styles.inlineIconBtn}
              >
                <MapPin color="#D97706" size={16} />
              </Pressable>
            </View>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Swap pickup and drop"
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              swapLocations();
            }}
            style={({ pressed }) => [styles.swapBtn, pressed && styles.pressed]}
          >
            <ArrowUpDown color={p.primary} size={18} />
          </Pressable>
        </Animated.View>

        {/* Quick Actions Strip */}
        <Animated.View entering={FadeInDown.delay(110).duration(260)} style={styles.quickRow}>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              void pickCurrentLocation();
            }}
            style={({ pressed }) => [styles.quickBtn, pressed && styles.pressed]}
          >
            {locatingGps ? (
              <ActivityIndicator size="small" color={p.primary} />
            ) : (
              <>
                <Crosshair color={p.primary} size={15} />
                <Text style={styles.quickText}>Use current location</Text>
              </>
            )}
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => openPinPicker(activeField)}
            style={({ pressed }) => [styles.quickBtn, pressed && styles.pressed]}
          >
            <MapPin color={p.primary} size={15} />
            <Text style={styles.quickText}>Locate on map</Text>
          </Pressable>
        </Animated.View>

        {/* Section Header */}
        <View style={styles.listHeader}>
          <Text style={styles.listHeaderText}>
            {showRecents ? 'RECENT & NEARBY' : `RESULTS (${suggestions.length})`}
          </Text>
          {searching ? <ActivityIndicator size="small" color={p.primary} /> : null}
        </View>

        {/* Up to 10 Live Suggestions or Shimmer Skeleton */}
        {searching && suggestions.length === 0 && !showRecents ? (
          <SuggestionSkeletonList rows={6} />
        ) : (
        <View style={styles.flex}>
          <FlashList
            data={displayRows}
            keyExtractor={(item) => item.id}
            keyboardShouldPersistTaps="always"
            keyboardDismissMode="on-drag"
            contentContainerStyle={styles.listContent}
            ListEmptyComponent={
              <View style={styles.emptyBox}>
                <Text style={styles.emptyText}>
                  {showRecents
                    ? 'Type at least 2 characters to search places, or tap Locate on map.'
                    : searching
                      ? 'Searching nearby places…'
                      : 'No matching places found. Try a street name, area, or PIN code.'}
                </Text>
              </View>
            }
            renderItem={({ item }) => (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  void applySelection(item);
                }}
                style={({ pressed }) => [styles.row, pressed && styles.pressed]}
              >
                <View style={styles.rowIcon}>
                  {showRecents ? (
                    <Clock color={p.primary} size={16} strokeWidth={2.2} />
                  ) : (
                    <MapPin color={p.primary} size={16} strokeWidth={2.2} />
                  )}
                </View>
                <View style={styles.rowBody}>
                  <Text style={styles.rowTitle} numberOfLines={1}>
                    {item.title}
                  </Text>
                  <Text style={styles.rowSub} numberOfLines={1}>
                    {item.subtitle}
                  </Text>
                </View>
                {typeof item.distanceKm === 'number' ? (
                  <Text style={styles.rowDist}>{formatDistanceKm(item.distanceKm)}</Text>
                ) : null}
              </Pressable>
            )}
          />
        </View>
        )}

        {/* Sticky Confirm CTA if both selected */}
        {pickup && drop ? (
          <Animated.View entering={FadeInUp.duration(220)} style={styles.footer}>
            <Pressable
              accessibilityRole="button"
              onPress={() => navigateToConfirm(pickup, drop)}
              style={({ pressed }) => [styles.cta, pressed && styles.pressed]}
            >
              <Text style={styles.ctaText}>
                {params.returnTo === '/parcel/send'
                  ? 'Confirm Parcel Route'
                  : 'Confirm Route & See Fare'}
              </Text>
              <ArrowRight color={p.onPrimary} size={18} strokeWidth={2.5} />
            </Pressable>
          </Animated.View>
        ) : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const p = colors.light;
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.surfaceContainerLowest },
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.pageMargin,
    paddingVertical: spacing.sm,
  },
  backBtn: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backIcon: { fontSize: 22, fontWeight: '700', color: p.onBackground },
  headerTitle: { fontFamily: fonts.extrabold, fontSize: 18, color: p.onBackground },
  pressed: { opacity: 0.78, transform: [{ scale: 0.98 }] },
  addStopBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 36,
    paddingHorizontal: spacing.md,
    borderRadius: radii.full,
    backgroundColor: p.secondaryContainer,
    justifyContent: 'center',
  },
  addStopText: { fontFamily: fonts.bold, fontSize: 12.5, color: p.onSecondaryContainer },
  inputsCard: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: spacing.pageMargin,
    padding: spacing.md,
    backgroundColor: p.surfaceContainerLow,
    borderRadius: radii.lg,
    gap: spacing.sm,
  },
  timelineCol: { width: 16, alignItems: 'center', justifyContent: 'center', gap: 4 },
  pickupDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: p.primary },
  timelineLine: { width: 2, height: 34, backgroundColor: p.outlineVariant },
  dropSquare: { width: 10, height: 10, borderRadius: 2, backgroundColor: '#D97706' },
  fieldsCol: { flex: 1, gap: spacing.xs },
  inputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    backgroundColor: '#FFFFFF',
    borderRadius: radii.md,
    paddingLeft: spacing.md,
    paddingRight: 4,
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  inputBoxActive: { borderColor: p.primary },
  textInput: { flex: 1, fontFamily: fonts.semibold, fontSize: 15, color: p.onSurface, paddingVertical: 8 },
  inlineIconBtn: {
    minWidth: 36,
    minHeight: 36,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.sm,
  },
  clearText: { fontSize: 20, fontWeight: '600', color: p.onSurfaceVariant, lineHeight: 22 },
  pinIconText: { fontSize: 12, fontWeight: '700', color: p.primary },
  swapBtn: {
    minWidth: 40,
    minHeight: 40,
    borderRadius: radii.full,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  swapText: { fontSize: 18, fontWeight: '700', color: p.primary },
  quickRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    paddingHorizontal: spacing.pageMargin,
    paddingTop: spacing.md,
  },
  quickBtn: {
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    minHeight: 44,
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickText: { fontFamily: fonts.bold, fontSize: 12.5, color: p.onSurface },
  listHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.pageMargin,
    paddingTop: spacing.md,
    paddingBottom: spacing.xs,
  },
  listHeaderText: {
    fontFamily: fonts.bold,
    fontSize: 11.5,
    color: p.onSurfaceVariant,
    letterSpacing: 0.7,
  },
  listContent: { paddingHorizontal: spacing.pageMargin, paddingBottom: 100 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 60,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: p.outlineVariant,
    gap: spacing.sm,
  },
  rowIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: p.surfaceContainerLow,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowIconText: { fontSize: 13, fontWeight: '700', color: p.primary },
  rowBody: { flex: 1, gap: 2 },
  rowTitle: { fontFamily: fonts.bold, fontSize: 14.5, color: p.onSurface },
  rowSub: { fontFamily: fonts.regular, fontSize: 12, color: p.onSurfaceVariant, lineHeight: 16 },
  rowDist: {
    fontFamily: fonts.bold,
    fontSize: 11.5,
    color: p.onSurfaceVariant,
    fontVariant: ['tabular-nums'],
  },
  emptyBox: { paddingVertical: spacing.xl, alignItems: 'center' },
  emptyText: { fontSize: 13, color: p.onSurfaceVariant, textAlign: 'center', lineHeight: 20 },
  footer: {
    padding: spacing.pageMargin,
    backgroundColor: p.surfaceContainerLowest,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: p.outlineVariant,
    ...elevation.floating,
  },
  cta: {
    minHeight: 52,
    borderRadius: radii.full,
    backgroundColor: p.primary,
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaText: { fontFamily: fonts.extrabold, fontSize: 15, color: p.onPrimary },
});
