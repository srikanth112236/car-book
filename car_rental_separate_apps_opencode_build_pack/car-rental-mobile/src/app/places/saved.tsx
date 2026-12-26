import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import * as Location from 'expo-location';
import { router } from 'expo-router';
import {
  Briefcase,
  Check,
  Crosshair,
  Home,
  LocateFixed,
  MapPin,
  Navigation,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import MapView, { type Region } from 'react-native-maps';
import { getMapTileUrlTemplate } from '../../services/mapsProvider';
import { LeafletMapView } from '../../components/maps/LeafletMapView';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScreenHeader } from '../../components/ScreenHeader';
import { showToast } from '../../components/ui/FloatingToast';
import { ASSETS_3D } from '../../constants/assets3d';
import {
  resolvePlaceDetails,
  reverseGeocodePoint,
  searchPlacesLive,
  type PlaceSuggestion,
} from '../../lib/places';
import {
  loadSavedPlaces,
  newSavedPlaceId,
  saveSavedPlaces,
} from '../../lib/saved-places';
import {
  MAX_SAVED_PLACES,
  SAVED_PLACE_ADDRESS_MAX,
  SAVED_PLACE_ADDRESS_MIN,
  SAVED_PLACE_DEFAULTS,
  SAVED_PLACE_LABEL_MAX,
  SAVED_PLACE_LABEL_MIN,
  removeSavedPlace,
  upsertSavedPlace,
  type SavedPlace,
  type SavedPlaceSource,
} from '../../lib/saved-places-rules';
import { colors, elevation, fonts, radii, spacing } from '../../theme/tokens';
import { useI18n } from '../../lib/i18n';

const p = colors.light;
const PRESET_LABELS = ['Home', 'Work', 'Gym', 'Airport'] as const;
const DEFAULT_LAT = 17.4401;
const DEFAULT_LNG = 78.3489;

function placeIcon(label: string) {
  const key = label.trim().toLowerCase();
  if (key.includes('home')) return Home;
  if (key.includes('work') || key.includes('office')) return Briefcase;
  return MapPin;
}

function sourceBadgeLabel(source?: SavedPlaceSource): string | null {
  if (source === 'gps') return 'GPS';
  if (source === 'map') return 'PIN';
  if (source === 'search') return 'SEARCH';
  return null;
}

export default function SavedPlacesScreen() {
  const { t } = useI18n();
  const mapRef = useRef<MapView | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const geocodeAbortRef = useRef<AbortController | null>(null);

  const [places, setPlaces] = useState<SavedPlace[]>(() =>
    SAVED_PLACE_DEFAULTS.map((place) => ({ ...place })),
  );
  const [activeTab, setActiveTab] = useState<'list' | 'form'>('list');

  // Form state
  const [label, setLabel] = useState('');
  const [address, setAddress] = useState('');
  const [flat, setFlat] = useState('');
  const [landmark, setLandmark] = useState('');
  const [pincode, setPincode] = useState('');
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [source, setSource] = useState<SavedPlaceSource>('manual');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Live GPS & search state
  const [locatingGps, setLocatingGps] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);

  // Interactive Map Pin Modal state
  const [mapModalOpen, setMapModalOpen] = useState(false);
  const [pinCenter, setPinCenter] = useState({ lat: DEFAULT_LAT, lng: DEFAULT_LNG });
  const [pinAddress, setPinAddress] = useState({
    title: 'Move map to set pin',
    subtitle: 'Drag map to adjust exact spot',
  });
  const [pinLoading, setPinLoading] = useState(false);

  useEffect(() => {
    let active = true;
    void loadSavedPlaces().then((rows) => {
      if (active) setPlaces(rows);
    });
    return () => {
      active = false;
      searchAbortRef.current?.abort();
      geocodeAbortRef.current?.abort();
    };
  }, []);

  // Debounced live address autocomplete
  useEffect(() => {
    if (!searchOpen) return;
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) {
      setSuggestions([]);
      setSearching(false);
      return;
    }
    const timer = setTimeout(() => {
      searchAbortRef.current?.abort();
      const controller = new AbortController();
      searchAbortRef.current = controller;
      setSearching(true);
      void searchPlacesLive(trimmed, {
        nearLat: coords?.lat ?? DEFAULT_LAT,
        nearLng: coords?.lng ?? DEFAULT_LNG,
        limit: 6,
        signal: controller.signal,
      })
        .then((rows) => {
          if (!controller.signal.aborted) {
            setSuggestions(rows);
            setSearching(false);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, 260);
    return () => clearTimeout(timer);
  }, [searchOpen, searchQuery, coords?.lat, coords?.lng]);

  const configuredCount = places.filter(
    (item) => item.address.trim().toLowerCase() !== 'not set yet',
  ).length;

  const persist = (next: SavedPlace[]) => {
    setPlaces(next);
    void saveSavedPlaces(next);
  };

  const resetForm = () => {
    setLabel('');
    setAddress('');
    setFlat('');
    setLandmark('');
    setPincode('');
    setCoords(null);
    setSource('manual');
    setSearchOpen(false);
    setSearchQuery('');
    setSuggestions([]);
    setError(null);
  };

  const switchTab = (next: 'list' | 'form') => {
    if (next === activeTab) return;
    void Haptics.selectionAsync().catch(() => undefined);
    setActiveTab(next);
  };

  const applyPincodeFromText = (text: string) => {
    const match = text.match(/\b\d{6}\b/);
    if (match) setPincode(match[0]);
  };

  const useCurrentLocation = async () => {
    setError(null);
    setLocatingGps(true);
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== 'granted') {
        setError('Allow location access to use your current GPS position.');
        setLocatingGps(false);
        return;
      }
      const pos = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      const lat = pos.coords.latitude;
      const lng = pos.coords.longitude;
      const resolved = await reverseGeocodePoint(lat, lng);
      const combined = [resolved.title, resolved.subtitle].filter(Boolean).join(', ');
      setCoords({ lat, lng });
      setAddress(combined.slice(0, SAVED_PLACE_ADDRESS_MAX));
      setSource('gps');
      applyPincodeFromText(combined);
      setSearchOpen(false);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
        () => undefined,
      );
    } catch {
      setError('Could not fetch GPS location. Try Search or Map Pin.');
    } finally {
      setLocatingGps(false);
    }
  };

  const selectSuggestion = async (item: PlaceSuggestion) => {
    void Haptics.selectionAsync().catch(() => undefined);
    setSearching(true);
    const point = await resolvePlaceDetails(item).catch(() => null);
    setSearching(false);
    const lat = point?.lat ?? item.lat;
    const lng = point?.lng ?? item.lng;
    const combined = [point?.label ?? item.title, point?.subtitle ?? item.subtitle]
      .filter(Boolean)
      .join(', ');
    setAddress(combined.slice(0, SAVED_PLACE_ADDRESS_MAX));
    if (lat && lng) setCoords({ lat, lng });
    setSource('search');
    applyPincodeFromText(combined);
    setSearchOpen(false);
    setSearchQuery('');
    setSuggestions([]);
    setError(null);
  };

  const lookupMapPin = async (lat: number, lng: number) => {
    geocodeAbortRef.current?.abort();
    const controller = new AbortController();
    geocodeAbortRef.current = controller;
    setPinLoading(true);
    const result = await reverseGeocodePoint(lat, lng, controller.signal);
    if (!controller.signal.aborted) {
      setPinAddress(result);
      setPinLoading(false);
    }
  };

  const openMapPicker = () => {
    void Haptics.selectionAsync().catch(() => undefined);
    const initLat = coords?.lat ?? DEFAULT_LAT;
    const initLng = coords?.lng ?? DEFAULT_LNG;
    setPinCenter({ lat: initLat, lng: initLng });
    setMapModalOpen(true);
    void lookupMapPin(initLat, initLng);
  };

  const snapMapToGps = async () => {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== 'granted') return;
    const pos = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    }).catch(() => null);
    if (!pos) return;
    const lat = pos.coords.latitude;
    const lng = pos.coords.longitude;
    setPinCenter({ lat, lng });
    mapRef.current?.animateToRegion(
      { latitude: lat, longitude: lng, latitudeDelta: 0.006, longitudeDelta: 0.006 },
      280,
    );
    void lookupMapPin(lat, lng);
  };

  const confirmMapPin = () => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    const combined = [pinAddress.title, pinAddress.subtitle].filter(Boolean).join(', ');
    setCoords({ lat: pinCenter.lat, lng: pinCenter.lng });
    setAddress(combined.slice(0, SAVED_PLACE_ADDRESS_MAX));
    setSource('map');
    applyPincodeFromText(combined);
    setMapModalOpen(false);
    setError(null);
  };

  const addPlace = () => {
    const result = upsertSavedPlace(
      places,
      {
        label,
        address,
        flat,
        landmark,
        pincode,
        lat: coords?.lat,
        lng: coords?.lng,
        source,
      },
      newSavedPlaceId,
    );
    if (!result.ok) {
      setError(result.message);
      setNotice(null);
      return;
    }
    const savedLabel = label.trim().replace(/\s+/g, ' ');
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    persist(result.places);
    resetForm();
    setNotice(
      result.updated
        ? `Updated ${savedLabel} with exact address.`
        : `Saved ${savedLabel} for 1-tap booking.`,
    );
    showToast(result.updated ? `Updated ${savedLabel}` : `Saved ${savedLabel}`);
    setActiveTab('list');
  };

  const startEdit = (place: SavedPlace) => {
    void Haptics.selectionAsync().catch(() => undefined);
    setLabel(place.label);
    setAddress(place.address === 'Not set yet' ? '' : place.address);
    setFlat(place.flat ?? '');
    setLandmark(place.landmark ?? '');
    setPincode(place.pincode ?? '');
    setCoords(
      typeof place.lat === 'number' && typeof place.lng === 'number'
        ? { lat: place.lat, lng: place.lng }
        : null,
    );
    setSource(place.source ?? 'manual');
    setSearchOpen(false);
    setError(null);
    setNotice(null);
    setActiveTab('form');
  };

  const deletePlace = (place: SavedPlace) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    persist(removeSavedPlace(places, place.id));
    setError(null);
    setNotice(`Removed ${place.label}.`);
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <ScreenHeader
        title={t('savedAddresses')}
        subtitle="GPS, map pin & search favourites"
        right={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Add saved address"
            onPress={() => {
              resetForm();
              setNotice(null);
              switchTab('form');
            }}
            style={({ pressed }) => [styles.addBtn, pressed && styles.pressed]}
          >
            <Plus color={p.primary} size={18} strokeWidth={2.5} />
          </Pressable>
        }
      />

      <View style={styles.heroWrap}>
        <View style={styles.heroCard}>
          <View style={styles.heroTop}>
            <Image
              source={ASSETS_3D.mascot.location}
              style={styles.heroImage}
              contentFit="contain"
            />
            <View style={styles.heroCopy}>
              <Text style={styles.heroTitle}>Pin exact addresses</Text>
              <Text style={styles.heroSub}>
                Use GPS, search places, or drop a map pin.
              </Text>
            </View>
            <View style={styles.countPill}>
              <Text style={styles.countText}>
                {configuredCount}/{MAX_SAVED_PLACES}
              </Text>
            </View>
          </View>

          <View style={styles.tabRail} accessibilityRole="tablist">
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: activeTab === 'list' }}
              onPress={() => switchTab('list')}
              style={[styles.tabBtn, activeTab === 'list' && styles.tabBtnActive]}
            >
              <Text style={[styles.tabText, activeTab === 'list' && styles.tabTextActive]}>
                My Places ({places.length})
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: activeTab === 'form' }}
              onPress={() => switchTab('form')}
              style={[styles.tabBtn, activeTab === 'form' && styles.tabBtnActive]}
            >
              <Text style={[styles.tabText, activeTab === 'form' && styles.tabTextActive]}>
                {label.trim() ? 'Edit Address' : 'Add Address'}
              </Text>
            </Pressable>
          </View>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {notice ? (
          <View style={styles.noticeBox}>
            <Text style={styles.noticeText}>{notice}</Text>
          </View>
        ) : null}

        {activeTab === 'list' ? (
          places.length === 0 ? (
            <View style={styles.emptyCard}>
              <Text style={styles.cardTitle}>No saved addresses yet</Text>
              <Text style={styles.cardSub}>
                Pin Home, Work, or favourites with exact coordinates.
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => switchTab('form')}
                style={({ pressed }) => [styles.cta, pressed && styles.pressed]}
              >
                <Text style={styles.ctaText}>Add your first address</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.listStack}>
              {places.map((item) => {
                const usable = item.address.trim().toLowerCase() !== 'not set yet';
                const Icon = placeIcon(item.label);
                const badge = sourceBadgeLabel(item.source);
                const extraLine = [item.flat, item.landmark, item.pincode]
                  .filter(Boolean)
                  .join(' · ');
                return (
                  <Pressable
                    key={item.id}
                    accessibilityRole="button"
                    onPress={() => startEdit(item)}
                    style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
                  >
                    <View style={[styles.iconBadge, !usable && styles.iconBadgeMuted]}>
                      <Icon
                        color={usable ? p.primary : p.outline}
                        size={17}
                        strokeWidth={2.2}
                      />
                    </View>
                    <View style={styles.cardBody}>
                      <View style={styles.titleRow}>
                        <Text style={styles.cardTitle} numberOfLines={1}>
                          {item.label}
                        </Text>
                        {!usable ? (
                          <View style={styles.unsetPill}>
                            <Text style={styles.unsetText}>Set now</Text>
                          </View>
                        ) : badge ? (
                          <View style={styles.sourcePill}>
                            <Text style={styles.sourcePillText}>{badge}</Text>
                          </View>
                        ) : null}
                      </View>
                      <Text
                        style={[styles.cardSub, !usable && styles.cardSubMuted]}
                        numberOfLines={2}
                      >
                        {item.address}
                      </Text>
                      {extraLine ? (
                        <Text style={styles.extraMeta} numberOfLines={1}>
                          {extraLine}
                        </Text>
                      ) : null}
                      {typeof item.lat === 'number' && typeof item.lng === 'number' ? (
                        <Text style={styles.coordMeta}>
                          {item.lat.toFixed(4)}, {item.lng.toFixed(4)}
                        </Text>
                      ) : null}
                      {usable ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Book ride to ${item.label}`}
                          onPress={() => {
                            void Haptics.selectionAsync().catch(() => undefined);
                            if (typeof item.lat === 'number' && typeof item.lng === 'number') {
                              router.push({
                                pathname: '/ride/location-picker',
                                params: {
                                  dropLabel: item.address,
                                  dropLat: String(item.lat),
                                  dropLng: String(item.lng),
                                },
                              } as never);
                            } else {
                              router.push({
                                pathname: '/ride/location-picker',
                                params: { dropLabel: item.address },
                              } as never);
                            }
                          }}
                          style={({ pressed }) => [styles.bookHereChip, pressed && styles.pressed]}
                        >
                          <Navigation color="#051610" size={11} strokeWidth={2.5} />
                          <Text style={styles.bookHereText}>Book here</Text>
                        </Pressable>
                      ) : null}
                    </View>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Edit ${item.label}`}
                      onPress={() => startEdit(item)}
                      style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
                    >
                      <Pencil color={p.primary} size={16} strokeWidth={2.2} />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Remove ${item.label}`}
                      onPress={() => deletePlace(item)}
                      style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
                    >
                      <Trash2 color={p.error} size={16} strokeWidth={2.2} />
                    </Pressable>
                  </Pressable>
                );
              })}
            </View>
          )
        ) : (
          <View style={styles.formCard}>
            {/* 3-way exact location collector */}
            <Text style={styles.label}>PICK EXACT LOCATION</Text>
            <View style={styles.pickerGrid}>
              <Pressable
                accessibilityRole="button"
                onPress={() => void useCurrentLocation()}
                style={({ pressed }) => [
                  styles.pickerTile,
                  source === 'gps' && styles.pickerTileActive,
                  pressed && styles.pressed,
                ]}
              >
                {locatingGps ? (
                  <ActivityIndicator size="small" color={p.primary} />
                ) : (
                  <LocateFixed
                    color={source === 'gps' ? '#051610' : p.primary}
                    size={17}
                    strokeWidth={2.3}
                  />
                )}
                <Text
                  style={[
                    styles.pickerTileText,
                    source === 'gps' && styles.pickerTileTextActive,
                  ]}
                >
                  Use GPS
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  setSearchOpen((prev) => !prev);
                }}
                style={({ pressed }) => [
                  styles.pickerTile,
                  (searchOpen || source === 'search') && styles.pickerTileActive,
                  pressed && styles.pressed,
                ]}
              >
                <Search
                  color={searchOpen || source === 'search' ? '#051610' : p.primary}
                  size={17}
                  strokeWidth={2.3}
                />
                <Text
                  style={[
                    styles.pickerTileText,
                    (searchOpen || source === 'search') && styles.pickerTileTextActive,
                  ]}
                >
                  Search
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                onPress={openMapPicker}
                style={({ pressed }) => [
                  styles.pickerTile,
                  source === 'map' && styles.pickerTileActive,
                  pressed && styles.pressed,
                ]}
              >
                <MapPin
                  color={source === 'map' ? '#051610' : p.primary}
                  size={17}
                  strokeWidth={2.3}
                />
                <Text
                  style={[
                    styles.pickerTileText,
                    source === 'map' && styles.pickerTileTextActive,
                  ]}
                >
                  Map Pin
                </Text>
              </Pressable>
            </View>

            {/* Inline live autocomplete search box */}
            {searchOpen ? (
              <View style={styles.searchPanel}>
                <View style={styles.searchInputRow}>
                  <Search color={p.outline} size={16} />
                  <TextInput
                    value={searchQuery}
                    onChangeText={setSearchQuery}
                    placeholder="Search building, street, area..."
                    placeholderTextColor={p.outline}
                    autoFocus
                    style={styles.searchInput}
                  />
                  {searching ? (
                    <ActivityIndicator size="small" color={p.primary} />
                  ) : searchQuery.length > 0 ? (
                    <Pressable onPress={() => setSearchQuery('')}>
                      <X color={p.outline} size={16} />
                    </Pressable>
                  ) : null}
                </View>
                {suggestions.length > 0 ? (
                  <View style={styles.suggestionList}>
                    {suggestions.map((item, idx) => (
                      <Pressable
                        key={item.id || `${item.title}-${idx}`}
                        onPress={() => void selectSuggestion(item)}
                        style={[
                          styles.suggestionRow,
                          idx < suggestions.length - 1 && styles.rowBorder,
                        ]}
                      >
                        <Navigation color={p.primary} size={14} strokeWidth={2.2} />
                        <View style={styles.suggestionCopy}>
                          <Text style={styles.suggestionTitle} numberOfLines={1}>
                            {item.title}
                          </Text>
                          {item.subtitle ? (
                            <Text style={styles.suggestionSub} numberOfLines={1}>
                              {item.subtitle}
                            </Text>
                          ) : null}
                        </View>
                      </Pressable>
                    ))}
                  </View>
                ) : searchQuery.trim().length >= 2 && !searching ? (
                  <Text style={styles.hint}>No matches found. Try Map Pin instead.</Text>
                ) : null}
              </View>
            ) : null}

            {/* Live coordinates confirmation badge */}
            {coords ? (
              <View style={styles.coordsBanner}>
                <Check color="#047857" size={14} strokeWidth={2.6} />
                <Text style={styles.coordsBannerText}>
                  Exact pin locked · {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)}
                </Text>
              </View>
            ) : null}

            <Text style={styles.label}>SAVE AS</Text>
            <View style={styles.presetRow}>
              {PRESET_LABELS.map((preset) => {
                const selected = label.trim().toLowerCase() === preset.toLowerCase();
                return (
                  <Pressable
                    key={preset}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => {
                      void Haptics.selectionAsync().catch(() => undefined);
                      setLabel(preset);
                      setError(null);
                    }}
                    style={[styles.presetChip, selected && styles.presetChipActive]}
                  >
                    <Text style={[styles.presetText, selected && styles.presetTextActive]}>
                      {preset}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>LABEL</Text>
              <TextInput
                accessibilityLabel="Place label"
                value={label}
                onChangeText={(value) => {
                  setLabel(value);
                  setError(null);
                }}
                placeholder="e.g. Home, Work, Parent's House"
                placeholderTextColor={p.outline}
                maxLength={SAVED_PLACE_LABEL_MAX}
                style={styles.input}
              />
              <Text style={styles.hint}>
                {SAVED_PLACE_LABEL_MIN}-{SAVED_PLACE_LABEL_MAX} chars. Matching names update in place.
              </Text>
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>FULL ADDRESS</Text>
              <TextInput
                accessibilityLabel="Place address"
                value={address}
                onChangeText={(value) => {
                  setAddress(value);
                  setError(null);
                }}
                placeholder="Area, street, building or pick above"
                placeholderTextColor={p.outline}
                maxLength={SAVED_PLACE_ADDRESS_MAX}
                multiline
                style={[styles.input, styles.inputMultiline]}
              />
              <Text style={styles.hint}>
                {SAVED_PLACE_ADDRESS_MIN}-{SAVED_PLACE_ADDRESS_MAX} chars.
              </Text>
            </View>

            <View style={styles.twoColRow}>
              <View style={styles.col}>
                <Text style={styles.label}>FLAT / FLOOR</Text>
                <TextInput
                  value={flat}
                  onChangeText={setFlat}
                  placeholder="Optional"
                  placeholderTextColor={p.outline}
                  maxLength={60}
                  style={styles.input}
                />
              </View>
              <View style={styles.col}>
                <Text style={styles.label}>PINCODE</Text>
                <TextInput
                  value={pincode}
                  onChangeText={(val) => setPincode(val.replace(/\D/g, '').slice(0, 6))}
                  placeholder="6 digits"
                  placeholderTextColor={p.outline}
                  keyboardType="number-pad"
                  maxLength={6}
                  style={[styles.input, styles.tabular]}
                />
              </View>
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>NEARBY LANDMARK (OPTIONAL)</Text>
              <TextInput
                value={landmark}
                onChangeText={setLandmark}
                placeholder="e.g. Opposite Metro Gate 2"
                placeholderTextColor={p.outline}
                maxLength={80}
                style={styles.input}
              />
            </View>

            {error ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : null}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Save address"
              onPress={addPlace}
              style={({ pressed }) => [styles.cta, pressed && styles.pressed]}
            >
              <Text style={styles.ctaText}>Save address</Text>
            </Pressable>
          </View>
        )}
      </ScrollView>

      {/* Interactive Full-Screen Map Pin Picker Modal */}
      <Modal
        visible={mapModalOpen}
        animationType="slide"
        onRequestClose={() => setMapModalOpen(false)}
      >
        <SafeAreaView style={styles.modalRoot} edges={['top', 'bottom']}>
          <View style={styles.modalHeader}>
            <Pressable
              accessibilityRole="button"
              onPress={() => setMapModalOpen(false)}
              style={styles.modalIconBtn}
            >
              <X color={p.onSurface} size={20} strokeWidth={2.4} />
            </Pressable>
            <View style={styles.modalHeadCopy}>
              <Text style={styles.modalTitle}>Drop exact pin</Text>
              <Text style={styles.modalSub}>Drag map to center on your doorway</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              onPress={() => void snapMapToGps()}
              style={styles.modalIconBtn}
            >
              <Crosshair color={p.primary} size={18} strokeWidth={2.4} />
            </Pressable>
          </View>

          <View style={styles.mapContainer}>
            {getMapTileUrlTemplate('osm-carto') ? (
              <LeafletMapView
                style={styles.map}
                tileUrl={getMapTileUrlTemplate('osm-carto')!}
                initialLat={pinCenter.lat}
                initialLng={pinCenter.lng}
                initialZoom={16}
                onRegionChangeComplete={(region: Region) => {
                  setPinCenter({ lat: region.latitude, lng: region.longitude });
                  void lookupMapPin(region.latitude, region.longitude);
                }}
              />
            ) : (
              <MapView
                ref={mapRef}
                style={styles.map}
                mapType="standard"
                initialRegion={{
                  latitude: pinCenter.lat,
                  longitude: pinCenter.lng,
                  latitudeDelta: 0.008,
                  longitudeDelta: 0.008,
                }}
                showsUserLocation
                onRegionChangeComplete={(region: Region) => {
                  setPinCenter({ lat: region.latitude, lng: region.longitude });
                  void lookupMapPin(region.latitude, region.longitude);
                }}
              />
            )}
            <View pointerEvents="none" style={styles.centerPinOverlay}>
              <View style={styles.pinHead}>
                <MapPin color="#FFFFFF" size={20} strokeWidth={2.5} />
              </View>
              <View style={styles.pinShadow} />
            </View>
          </View>

          <View style={styles.modalSheet}>
            <View style={styles.pinAddressRow}>
              <View style={styles.pinAddressCopy}>
                <Text style={styles.pinTitle} numberOfLines={1}>
                  {pinLoading ? 'Finding address…' : pinAddress.title}
                </Text>
                <Text style={styles.pinSub} numberOfLines={2}>
                  {pinLoading
                    ? `${pinCenter.lat.toFixed(5)}, ${pinCenter.lng.toFixed(5)}`
                    : pinAddress.subtitle}
                </Text>
              </View>
              {pinLoading ? <ActivityIndicator color={p.primary} /> : null}
            </View>
            <Pressable
              accessibilityRole="button"
              onPress={confirmMapPin}
              style={({ pressed }) => [styles.cta, pressed && styles.pressed]}
            >
              <Text style={styles.ctaText}>Confirm this pin</Text>
            </Pressable>
          </View>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background },
  addBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroWrap: { paddingHorizontal: spacing.pageMargin, paddingBottom: 10 },
  heroCard: {
    backgroundColor: '#051610',
    borderRadius: radii.xl,
    padding: 14,
    gap: 12,
    ...elevation.floating,
  },
  heroTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  heroImage: { width: 46, height: 46, borderRadius: 12 },
  heroCopy: { flex: 1, gap: 2 },
  heroTitle: { fontFamily: fonts.extrabold, fontSize: 15.5, color: '#FFFFFF' },
  heroSub: { fontFamily: fonts.medium, fontSize: 11.5, color: '#A7F3D0', lineHeight: 16 },
  countPill: {
    backgroundColor: 'rgba(159,253,211,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(159,253,211,0.28)',
    borderRadius: radii.full,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  countText: {
    fontFamily: fonts.extrabold,
    fontSize: 11,
    color: '#9FFDD3',
    fontVariant: ['tabular-nums'],
  },
  tabRail: {
    flexDirection: 'row',
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: radii.full,
    padding: 3,
    gap: 3,
  },
  tabBtn: {
    flex: 1,
    minHeight: 34,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBtnActive: { backgroundColor: '#9FFDD3' },
  tabText: { fontFamily: fonts.bold, fontSize: 12, color: '#D1FAE5', fontVariant: ['tabular-nums'] },
  tabTextActive: { color: '#051610' },
  scroll: { paddingHorizontal: spacing.pageMargin, gap: 10, paddingBottom: 36 },
  listStack: { gap: 8 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.xl,
    paddingLeft: 12,
    paddingRight: 6,
    paddingVertical: 11,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    gap: 8,
  },
  cardPressed: { opacity: 0.9, transform: [{ scale: 0.99 }] },
  iconBadge: {
    width: 36,
    height: 36,
    borderRadius: 11,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBadgeMuted: { backgroundColor: p.surfaceContainerLow },
  cardBody: { flex: 1, gap: 2 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  cardTitle: { fontFamily: fonts.bold, fontSize: 14, color: p.onSurface, flexShrink: 1 },
  unsetPill: {
    backgroundColor: '#FEF3C7',
    borderRadius: radii.full,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  unsetText: { fontFamily: fonts.bold, fontSize: 9.5, color: '#92400E' },
  sourcePill: {
    backgroundColor: '#ECFDF5',
    borderRadius: radii.full,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  sourcePillText: { fontFamily: fonts.bold, fontSize: 9.5, color: '#065F46', letterSpacing: 0.4 },
  cardSub: { fontFamily: fonts.regular, fontSize: 12, color: p.onSurfaceVariant, lineHeight: 17 },
  cardSubMuted: { color: p.outline },
  extraMeta: { fontFamily: fonts.semibold, fontSize: 11, color: p.onSurfaceVariant },
  coordMeta: {
    fontFamily: fonts.medium,
    fontSize: 10.5,
    color: p.primary,
    fontVariant: ['tabular-nums'],
  },
  bookHereChip: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#9FFDD3',
    borderRadius: radii.full,
    paddingHorizontal: 9,
    paddingVertical: 4,
    marginTop: 4,
  },
  bookHereText: {
    fontFamily: fonts.extrabold,
    fontSize: 10.5,
    color: '#051610',
  },
  emptyCard: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.xl,
    padding: 20,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    alignItems: 'center',
    gap: 8,
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.72 },
  formCard: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    padding: 14,
    gap: 11,
  },
  pickerGrid: { flexDirection: 'row', gap: 8 },
  pickerTile: {
    flex: 1,
    minHeight: 54,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 6,
  },
  pickerTileActive: { backgroundColor: '#9FFDD3', borderColor: '#34D399' },
  pickerTileText: { fontFamily: fonts.bold, fontSize: 11.5, color: p.primary },
  pickerTileTextActive: { color: '#051610' },
  searchPanel: {
    backgroundColor: p.surfaceContainerLow,
    borderRadius: radii.lg,
    padding: 8,
    gap: 6,
    borderWidth: 1,
    borderColor: p.outlineVariant,
  },
  searchInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.md,
    paddingHorizontal: 10,
    minHeight: 42,
  },
  searchInput: {
    flex: 1,
    fontFamily: fonts.medium,
    fontSize: 13,
    color: p.onSurface,
    paddingVertical: 6,
  },
  suggestionList: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.md,
    overflow: 'hidden',
  },
  suggestionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: p.outlineVariant },
  suggestionCopy: { flex: 1, gap: 1 },
  suggestionTitle: { fontFamily: fonts.bold, fontSize: 12.5, color: p.onSurface },
  suggestionSub: { fontFamily: fonts.regular, fontSize: 11, color: p.onSurfaceVariant },
  coordsBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#ECFDF5',
    borderRadius: radii.md,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  coordsBannerText: {
    fontFamily: fonts.bold,
    fontSize: 11.5,
    color: '#065F46',
    fontVariant: ['tabular-nums'],
  },
  presetRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  presetChip: {
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    backgroundColor: p.surfaceContainerLow,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  presetChipActive: { backgroundColor: '#051610', borderColor: '#051610' },
  presetText: { fontFamily: fonts.semibold, fontSize: 12, color: p.onSurfaceVariant },
  presetTextActive: { color: '#9FFDD3' },
  fieldGroup: { gap: 5 },
  twoColRow: { flexDirection: 'row', gap: 8 },
  col: { flex: 1, gap: 5 },
  label: {
    fontFamily: fonts.bold,
    fontSize: 10.5,
    letterSpacing: 0.6,
    color: p.onSurfaceVariant,
  },
  hint: { fontFamily: fonts.regular, fontSize: 11, color: p.outline, lineHeight: 15 },
  input: {
    minHeight: 44,
    borderRadius: radii.md,
    backgroundColor: p.surfaceContainerLow,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontFamily: fonts.medium,
    fontSize: 13.5,
    color: p.onSurface,
  },
  inputMultiline: { minHeight: 70, textAlignVertical: 'top' },
  tabular: { fontVariant: ['tabular-nums'] },
  errorBox: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: radii.md,
    padding: 10,
  },
  errorText: { fontFamily: fonts.semibold, color: '#B91C1C', fontSize: 12.5 },
  noticeBox: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: radii.md,
    padding: 10,
  },
  noticeText: { fontFamily: fonts.bold, color: '#065F46', fontSize: 12.5 },
  cta: {
    minHeight: 48,
    width: '100%',
    borderRadius: radii.full,
    backgroundColor: p.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaText: { fontFamily: fonts.bold, fontSize: 14, color: p.onPrimary },
  modalRoot: { flex: 1, backgroundColor: p.background },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: spacing.pageMargin,
    paddingVertical: spacing.sm,
    backgroundColor: p.surfaceContainerLowest,
    borderBottomWidth: 1,
    borderBottomColor: p.outlineVariant,
  },
  modalIconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: p.surfaceContainerLow,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalHeadCopy: { flex: 1 },
  modalTitle: { fontFamily: fonts.extrabold, fontSize: 15.5, color: p.onSurface },
  modalSub: { fontFamily: fonts.medium, fontSize: 11.5, color: p.onSurfaceVariant },
  mapContainer: { flex: 1, position: 'relative' },
  map: { flex: 1 },
  centerPinOverlay: {
    position: 'absolute',
    top: '50%',
    left: '50%',
    marginLeft: -20,
    marginTop: -42,
    alignItems: 'center',
  },
  pinHead: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#051610',
    borderWidth: 2,
    borderColor: '#9FFDD3',
    alignItems: 'center',
    justifyContent: 'center',
    ...elevation.floating,
  },
  pinShadow: {
    width: 10,
    height: 4,
    borderRadius: 5,
    backgroundColor: 'rgba(5,22,16,0.35)',
    marginTop: 2,
  },
  modalSheet: {
    backgroundColor: p.surfaceContainerLowest,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    padding: spacing.pageMargin,
    gap: 12,
    ...elevation.floating,
  },
  pinAddressRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  pinAddressCopy: { flex: 1, gap: 2 },
  pinTitle: { fontFamily: fonts.extrabold, fontSize: 14.5, color: p.onSurface },
  pinSub: { fontFamily: fonts.regular, fontSize: 12, color: p.onSurfaceVariant, lineHeight: 17 },
});
