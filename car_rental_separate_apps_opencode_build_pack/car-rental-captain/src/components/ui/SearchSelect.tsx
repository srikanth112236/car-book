import * as Haptics from 'expo-haptics';
import { Check, ChevronDown, LocateFixed, Search, X } from 'lucide-react-native';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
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

export interface SearchSelectProps {
  title: string;
  placeholder: string;
  value: string;
  options: string[];
  onSelect: (value: string) => void;
  icon?: ReactNode;
  disabled?: boolean;
  emptyText?: string;
  allowCustom?: boolean;
  onUseGps?: () => void | Promise<void>;
  gpsLoading?: boolean;
  gpsLabel?: string;
}

export function SearchSelect({
  title,
  placeholder,
  value,
  options,
  onSelect,
  icon,
  disabled = false,
  emptyText = 'No matches found',
  allowCustom = false,
  onUseGps,
  gpsLoading = false,
  gpsLabel = 'Use GPS',
}: SearchSelectProps) {
  const { height: windowHeight } = useWindowDimensions();
  const [open, setOpen] = useState(false);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [query, setQuery] = useState('');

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
      : Math.round(windowHeight * 0.72);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((item) => item.toLowerCase().includes(q));
  }, [options, query]);

  const trimmedQuery = query.trim();
  const canUseCustom =
    allowCustom &&
    trimmedQuery.length >= 2 &&
    !options.some((o) => o.toLowerCase() === trimmedQuery.toLowerCase());

  const close = () => {
    setOpen(false);
    setQuery('');
  };

  const handlePick = (item: string) => {
    void Haptics.selectionAsync().catch(() => undefined);
    onSelect(item);
    close();
  };

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}: ${value || placeholder}`}
        disabled={disabled}
        onPress={() => {
          void Haptics.selectionAsync().catch(() => undefined);
          setOpen(true);
        }}
        style={({ pressed }) => [
          styles.trigger,
          disabled && styles.triggerDisabled,
          pressed && styles.triggerPressed,
        ]}
      >
        {icon ? <View style={styles.iconSlot}>{icon}</View> : null}
        <Text
          numberOfLines={1}
          style={[styles.triggerText, !value && styles.placeholderText]}
        >
          {value || placeholder}
        </Text>
        <ChevronDown color={INK_MUTED} size={16} strokeWidth={2.2} />
      </Pressable>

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
              { maxHeight: sheetMaxHeight },
              keyboardHeight > 0 && styles.sheetKeyboardOpen,
            ]}
          >
            <View style={styles.handle} />

            <View style={styles.header}>
              <Text style={styles.title}>{title}</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close"
                hitSlop={10}
                onPress={close}
                style={styles.closeBtn}
              >
                <X color={INK} size={18} strokeWidth={2.3} />
              </Pressable>
            </View>

            <View style={styles.searchRow}>
              <View style={styles.searchBox}>
                <Search color={INK_MUTED} size={16} strokeWidth={2.1} />
                <TextInput
                  value={query}
                  onChangeText={setQuery}
                  placeholder={`Search ${title.toLowerCase()}...`}
                  placeholderTextColor="#94A39B"
                  autoCorrect={false}
                  style={styles.searchInput}
                />
                {query.length > 0 ? (
                  <Pressable hitSlop={8} onPress={() => setQuery('')}>
                    <X color={INK_MUTED} size={14} strokeWidth={2.4} />
                  </Pressable>
                ) : null}
              </View>

              {onUseGps ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={gpsLoading}
                  onPress={async () => {
                    await onUseGps();
                    close();
                  }}
                  style={({ pressed }) => [styles.gpsBtn, pressed && styles.triggerPressed]}
                >
                  {gpsLoading ? (
                    <ActivityIndicator size="small" color={ACCENT} />
                  ) : (
                    <>
                      <LocateFixed color={ACCENT} size={15} strokeWidth={2.3} />
                      <Text style={styles.gpsBtnText}>{gpsLabel}</Text>
                    </>
                  )}
                </Pressable>
              ) : null}
            </View>

            <FlatList
              data={filtered}
              extraData={value}
              keyExtractor={(item) => item}
              keyboardShouldPersistTaps="always"
              nestedScrollEnabled
              showsVerticalScrollIndicator={false}
              style={styles.list}
              contentContainerStyle={styles.listContent}
              ListHeaderComponent={
                canUseCustom ? (
                  <Pressable
                    onPress={() => handlePick(trimmedQuery)}
                    style={styles.optionRow}
                  >
                    <Text style={[styles.optionText, styles.customText]}>
                      Use &ldquo;{trimmedQuery}&rdquo;
                    </Text>
                  </Pressable>
                ) : undefined
              }
              ListEmptyComponent={
                !canUseCustom ? (
                  <View style={styles.emptyBox}>
                    <Text style={styles.emptyText}>{emptyText}</Text>
                  </View>
                ) : undefined
              }
              renderItem={({ item }) => {
                const selected = item.toLowerCase() === value.toLowerCase();
                return (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => handlePick(item)}
                    style={({ pressed }) => [
                      styles.optionRow,
                      selected && styles.optionSelected,
                      pressed && styles.optionPressed,
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[styles.optionText, selected && styles.optionTextSelected]}
                    >
                      {item}
                    </Text>
                    {selected ? <Check color={ACCENT} size={17} strokeWidth={2.6} /> : null}
                  </Pressable>
                );
              }}
            />
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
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
  triggerDisabled: { opacity: 0.5 },
  triggerPressed: { opacity: 0.82 },
  iconSlot: { alignItems: 'center', justifyContent: 'center' },
  triggerText: {
    flex: 1,
    fontFamily: fonts.semibold,
    fontSize: 14,
    color: INK,
  },
  placeholderText: {
    color: '#94A39B',
    fontFamily: fonts.medium,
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
    gap: 12,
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
  title: {
    fontFamily: fonts.extrabold,
    fontSize: 17,
    color: INK,
    letterSpacing: -0.3,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#F2F5F3',
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchBox: {
    flex: 1,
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
  gpsBtn: {
    height: 42,
    paddingHorizontal: 12,
    borderRadius: 11,
    backgroundColor: '#EBF5F0',
    borderWidth: 1.25,
    borderColor: '#BFE0CE',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  gpsBtnText: {
    fontFamily: fonts.bold,
    fontSize: 12.5,
    color: ACCENT,
  },
  list: { flexGrow: 0, flexShrink: 1, minHeight: 120 },
  listContent: { paddingBottom: 8 },
  optionRow: {
    height: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    borderRadius: radii.md,
  },
  optionSelected: {
    backgroundColor: '#EBF5F0',
  },
  optionPressed: {
    backgroundColor: '#F2F5F3',
  },
  optionText: {
    flex: 1,
    fontFamily: fonts.semibold,
    fontSize: 14,
    color: INK,
  },
  optionTextSelected: {
    color: ACCENT,
    fontFamily: fonts.extrabold,
  },
  customText: {
    color: ACCENT,
  },
  emptyBox: {
    paddingVertical: 28,
    alignItems: 'center',
  },
  emptyText: {
    fontFamily: fonts.medium,
    fontSize: 13,
    color: INK_MUTED,
  },
});
