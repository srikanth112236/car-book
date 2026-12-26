import * as Haptics from 'expo-haptics';
import { Check, ChevronDown, MapPin, Search, Sparkles, X } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { fonts, radii } from '../../theme/tokens';

const INK = '#0B1712';
const INK_MUTED = '#4F5E57';
const ACCENT = '#005D42';
const DEBOUNCE_MS = 220;
const THROTTLE_MS = 180;

export interface ServiceZoneOption {
  zoneId: string;
  name?: string | null;
  city?: string | null;
}

interface ServiceZoneMultiSelectProps {
  zones: ServiceZoneOption[];
  selectedIds: string[];
  onChange: (nextIds: string[]) => void;
  title?: string;
  placeholder?: string;
  emptyText?: string;
  loading?: boolean;
  testIDPrefix?: string;
}

function zoneLabel(z: ServiceZoneOption): string {
  return z.name?.trim() || z.zoneId;
}

export function ServiceZoneMultiSelect({
  zones,
  selectedIds,
  onChange,
  title = 'Service Zones',
  placeholder = 'Select service zones',
  emptyText = 'No service zones configured yet.',
  loading = false,
  testIDPrefix = 'captain-zone',
}: ServiceZoneMultiSelectProps) {
  const { height: windowHeight } = useWindowDimensions();
  const [open, setOpen] = useState(false);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [rawQuery, setRawQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const lastThrottleRef = useRef(0);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!open) {
      setKeyboardHeight(0);
      return;
    }
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, (e) => {
      setKeyboardHeight(e.endCoordinates?.height ?? 0);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardHeight(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [open]);

  const sheetMaxHeight =
    keyboardHeight > 0
      ? Math.max(260, windowHeight - keyboardHeight - 56)
      : Math.round(windowHeight * 0.78);

  // Combined throttle + debounce so typing stays smooth on cheap Android phones.
  useEffect(() => {
    const now = Date.now();
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);

    if (rawQuery.trim() === '') {
      setDebouncedQuery('');
      lastThrottleRef.current = now;
      return;
    }

    const elapsed = now - lastThrottleRef.current;
    const wait = elapsed >= THROTTLE_MS ? DEBOUNCE_MS : THROTTLE_MS;

    debounceTimerRef.current = setTimeout(() => {
      lastThrottleRef.current = Date.now();
      setDebouncedQuery(rawQuery.trim().toLowerCase());
    }, wait);

    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    };
  }, [rawQuery]);

  const zoneMap = useMemo(() => {
    const map = new Map<string, ServiceZoneOption>();
    for (const z of zones) map.set(z.zoneId, z);
    return map;
  }, [zones]);

  const selectedZones = useMemo(
    () =>
      selectedIds.map((id) => zoneMap.get(id) ?? { zoneId: id, name: id }),
    [selectedIds, zoneMap],
  );

  const filteredZones = useMemo(() => {
    if (!debouncedQuery) return zones;
    return zones.filter((z) => {
      const name = (z.name || '').toLowerCase();
      const city = (z.city || '').toLowerCase();
      const id = z.zoneId.toLowerCase();
      return (
        name.includes(debouncedQuery) ||
        city.includes(debouncedQuery) ||
        id.includes(debouncedQuery)
      );
    });
  }, [zones, debouncedQuery]);

  // Top suggestions while searching (unique city or zone name prefixes not already selected).
  const suggestions = useMemo(() => {
    if (!debouncedQuery) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const z of filteredZones) {
      const label = zoneLabel(z);
      if (!selectedIds.includes(z.zoneId) && !seen.has(label.toLowerCase())) {
        seen.add(label.toLowerCase());
        out.push(label);
      }
      if (z.city && z.city.toLowerCase().includes(debouncedQuery) && !seen.has(z.city.toLowerCase())) {
        seen.add(z.city.toLowerCase());
        out.push(z.city);
      }
      if (out.length >= 5) break;
    }
    return out;
  }, [filteredZones, debouncedQuery, selectedIds]);

  const toggle = (zoneId: string) => {
    void Haptics.selectionAsync().catch(() => undefined);
    if (selectedIds.includes(zoneId)) {
      onChange(selectedIds.filter((id) => id !== zoneId));
    } else {
      onChange([...selectedIds, zoneId]);
    }
  };

  const selectAllVisible = () => {
    void Haptics.selectionAsync().catch(() => undefined);
    const merged = new Set([...selectedIds, ...filteredZones.map((z) => z.zoneId)]);
    onChange(Array.from(merged));
  };

  const clearAll = () => {
    void Haptics.selectionAsync().catch(() => undefined);
    onChange([]);
  };

  const close = () => {
    setOpen(false);
    setRawQuery('');
    setDebouncedQuery('');
  };

  const summaryText =
    selectedIds.length === 0
      ? placeholder
      : selectedIds.length === 1
        ? zoneLabel(selectedZones[0])
        : `${selectedIds.length} zones selected`;

  return (
    <View style={styles.wrap}>
      {/* Compact Trigger */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}: ${summaryText}`}
        testID={`${testIDPrefix}-trigger`}
        hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
        onPress={() => {
          void Haptics.selectionAsync().catch(() => undefined);
          setOpen(true);
        }}
        style={({ pressed }) => [
          styles.trigger,
          pressed && styles.pressed,
        ]}
      >
        <MapPin color={INK_MUTED} size={16} strokeWidth={2} />
        <Text
          numberOfLines={1}
          style={[styles.triggerText, selectedIds.length === 0 && styles.placeholder]}
        >
          {zones.length === 0 ? emptyText : summaryText}
        </Text>
        {selectedIds.length > 0 ? (
          <View style={styles.countBadge}>
            <Text style={styles.countBadgeText}>{selectedIds.length}</Text>
          </View>
        ) : null}
        <ChevronDown color={INK_MUTED} size={16} strokeWidth={2.2} />
      </Pressable>

      {/* Selected Chips Preview */}
      {selectedZones.length > 0 ? (
        <View style={styles.selectedRow}>
          {selectedZones.map((z) => (
            <Pressable
              key={z.zoneId}
              accessibilityRole="button"
              accessibilityLabel={`Remove ${zoneLabel(z)}`}
              testID={`${testIDPrefix}-${z.zoneId}`}
              onPress={() => toggle(z.zoneId)}
              style={styles.selectedChip}
            >
              <Text style={styles.selectedChipText} numberOfLines={1}>
                {zoneLabel(z)}
                {z.city ? ` · ${z.city}` : ''}
              </Text>
              <X color={ACCENT} size={12} strokeWidth={2.6} />
            </Pressable>
          ))}
        </View>
      ) : null}

      {/* Full-Width Multi-Select Bottom Sheet */}
      <Modal
        visible={open}
        transparent
        animationType="slide"
        statusBarTranslucent
        onRequestClose={close}
      >
        <View
          style={[
            styles.backdrop,
            keyboardHeight > 0 && { paddingBottom: keyboardHeight },
          ]}
        >
          <Pressable style={StyleSheet.absoluteFill} onPress={close} />

          <View
            style={[
              styles.sheet,
              keyboardHeight > 0
                ? { height: sheetMaxHeight }
                : { maxHeight: sheetMaxHeight },
              keyboardHeight > 0 && styles.sheetKeyboardOpen,
            ]}
          >
            <View style={styles.handle} />

            <View style={styles.header}>
              <View style={styles.headerCopy}>
                <Text style={styles.title}>{title}</Text>
                <Text style={styles.subtitle}>
                  {selectedIds.length} of {zones.length} selected
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                hitSlop={10}
                onPress={close}
                style={styles.closeBtn}
              >
                <X color={INK} size={18} strokeWidth={2.3} />
              </Pressable>
            </View>

            {/* Debounced Search Box */}
            <View style={styles.searchBox}>
              <Search color={INK_MUTED} size={16} strokeWidth={2.1} />
              <TextInput
                value={rawQuery}
                onChangeText={setRawQuery}
                placeholder="Search zone or city..."
                placeholderTextColor="#94A39B"
                autoCorrect={false}
                style={styles.searchInput}
                testID={`${testIDPrefix}-search`}
              />
              {rawQuery.length > 0 ? (
                <Pressable hitSlop={8} onPress={() => setRawQuery('')}>
                  <X color={INK_MUTED} size={14} strokeWidth={2.4} />
                </Pressable>
              ) : null}
            </View>

            {/* Search Suggestions */}
            {suggestions.length > 0 ? (
              <View style={styles.suggestRow}>
                <Sparkles color={ACCENT} size={12} strokeWidth={2.3} />
                {suggestions.map((s) => (
                  <Pressable
                    key={s}
                    onPress={() => setRawQuery(s)}
                    style={styles.suggestChip}
                  >
                    <Text style={styles.suggestText}>{s}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}

            {/* Quick Bulk Actions */}
            <View style={styles.actionRow}>
              <Pressable hitSlop={6} onPress={selectAllVisible}>
                <Text style={styles.actionLink}>
                  Select all ({filteredZones.length})
                </Text>
              </Pressable>
              {selectedIds.length > 0 ? (
                <Pressable hitSlop={6} onPress={clearAll}>
                  <Text style={styles.clearLink}>Clear all</Text>
                </Pressable>
              ) : null}
            </View>

            <FlatList
              data={filteredZones}
              extraData={selectedIds}
              keyExtractor={(item) => item.zoneId}
              keyboardShouldPersistTaps="always"
              nestedScrollEnabled
              showsVerticalScrollIndicator={false}
              style={styles.list}
              contentContainerStyle={styles.listContent}
              ListEmptyComponent={
                <View style={styles.emptyBox}>
                  <Text style={styles.emptyText}>
                    {loading
                      ? 'Loading service zones...'
                      : debouncedQuery
                        ? `No zones match "${debouncedQuery}"`
                        : emptyText}
                  </Text>
                </View>
              }
              renderItem={({ item }) => {
                const selected = selectedIds.includes(item.zoneId);
                return (
                  <Pressable
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: selected }}
                    onPress={() => toggle(item.zoneId)}
                    style={({ pressed }) => [
                      styles.row,
                      selected && styles.rowSelected,
                      pressed && styles.rowPressed,
                    ]}
                  >
                    <View style={[styles.checkbox, selected && styles.checkboxChecked]}>
                      {selected ? <Check color="#FFFFFF" size={12} strokeWidth={3} /> : null}
                    </View>
                    <View style={styles.rowCopy}>
                      <Text
                        numberOfLines={1}
                        style={[styles.rowTitle, selected && styles.rowTitleSelected]}
                      >
                        {zoneLabel(item)}
                      </Text>
                      {item.city ? (
                        <Text numberOfLines={1} style={styles.rowSub}>
                          {item.city}
                        </Text>
                      ) : null}
                    </View>
                  </Pressable>
                );
              }}
            />

            <Pressable
              accessibilityRole="button"
              onPress={close}
              style={({ pressed }) => [styles.doneBtn, pressed && styles.pressed]}
            >
              <Text style={styles.doneBtnText}>
                Done ({selectedIds.length} selected)
              </Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  trigger: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    borderRadius: 11,
    borderWidth: 1.25,
    borderColor: '#DDE5E0',
    backgroundColor: '#F6F8F7',
  },
  triggerDisabled: { opacity: 0.6 },
  pressed: { opacity: 0.84 },
  triggerText: {
    flex: 1,
    fontFamily: fonts.semibold,
    fontSize: 14,
    color: INK,
  },
  placeholder: {
    color: '#94A39B',
    fontFamily: fonts.medium,
  },
  countBadge: {
    minWidth: 22,
    height: 20,
    borderRadius: 10,
    backgroundColor: ACCENT,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countBadgeText: {
    fontFamily: fonts.extrabold,
    fontSize: 11,
    color: '#FFFFFF',
  },
  selectedRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  selectedChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.full,
    backgroundColor: '#EBF5F0',
    borderWidth: 1,
    borderColor: '#BFE0CE',
    maxWidth: '100%',
  },
  selectedChipText: {
    fontFamily: fonts.bold,
    fontSize: 11.5,
    color: ACCENT,
  },
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(4,20,14,0.52)',
  },
  sheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: Platform.OS === 'ios' ? 28 : 16,
    gap: 10,
  },
  sheetKeyboardOpen: {
    paddingBottom: 12,
  },
  handle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#D6DFDA',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerCopy: { gap: 1 },
  title: { fontFamily: fonts.extrabold, fontSize: 17, color: INK, letterSpacing: -0.3 },
  subtitle: { fontFamily: fonts.medium, fontSize: 12, color: INK_MUTED },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#F2F5F3',
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchBox: {
    height: 42,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    borderRadius: 11,
    backgroundColor: '#F6F8F7',
    borderWidth: 1.25,
    borderColor: '#DDE5E0',
  },
  searchInput: {
    flex: 1,
    fontFamily: fonts.semibold,
    fontSize: 14,
    color: INK,
    paddingVertical: 0,
  },
  suggestRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  suggestChip: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radii.full,
    backgroundColor: '#EBF5F0',
    borderWidth: 1,
    borderColor: '#BFE0CE',
  },
  suggestText: {
    fontFamily: fonts.bold,
    fontSize: 11,
    color: ACCENT,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  actionLink: { fontFamily: fonts.bold, fontSize: 12, color: ACCENT },
  clearLink: { fontFamily: fonts.bold, fontSize: 12, color: '#B91C1C' },
  list: { flexGrow: 0, flexShrink: 1, minHeight: 120 },
  listContent: { paddingBottom: 8 },
  row: {
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: radii.md,
  },
  rowSelected: { backgroundColor: '#EBF5F0' },
  rowPressed: { backgroundColor: '#F2F5F3' },
  checkbox: {
    width: 19,
    height: 19,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: '#B8C5BE',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxChecked: { backgroundColor: ACCENT, borderColor: ACCENT },
  rowCopy: { flex: 1, gap: 1 },
  rowTitle: { fontFamily: fonts.semibold, fontSize: 14, color: INK },
  rowTitleSelected: { color: ACCENT, fontFamily: fonts.extrabold },
  rowSub: { fontFamily: fonts.medium, fontSize: 11.5, color: INK_MUTED },
  emptyBox: { paddingVertical: 26, alignItems: 'center' },
  emptyText: { fontFamily: fonts.medium, fontSize: 13, color: INK_MUTED },
  doneBtn: {
    height: 44,
    borderRadius: 11,
    backgroundColor: ACCENT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  doneBtnText: { fontFamily: fonts.extrabold, fontSize: 14, color: '#FFFFFF' },
});
