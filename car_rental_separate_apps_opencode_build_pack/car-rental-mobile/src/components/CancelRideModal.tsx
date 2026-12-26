import { useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useI18n } from '../lib/i18n';
import { colors, elevation, radii, spacing } from '../theme/tokens';

const p = colors.light;

export const CANCEL_REASONS: { code: string; label: string }[] = [
  { code: 'wait_too_long', label: 'Wait time is too long' },
  { code: 'changed_plan', label: 'Changed my mind / plans' },
  { code: 'wrong_location', label: 'Booked wrong pickup or drop' },
  { code: 'change_vehicle', label: 'Want to change vehicle type' },
  { code: 'found_another_ride', label: 'Found another ride' },
  { code: 'fare_too_high', label: 'Fare is higher than expected' },
  { code: 'other', label: 'Other reason' },
];

const OTHER_MIN_CHARS = 25;

type Props = {
  visible: boolean;
  loading?: boolean;
  title?: string;
  policyNote?: string;
  onClose: () => void;
  onConfirm: (payload: { reasonCode: string; note?: string }) => void;
};

/**
 * Shared cancellation reason bottom sheet for Customer app.
 * Enforces >= 25 characters when "Other reason" is selected.
 */
export function CancelRideModal({
  visible,
  loading = false,
  title,
  policyNote,
  onClose,
  onConfirm,
}: Props) {
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const [selectedCode, setSelectedCode] = useState<string>('wait_too_long');
  const [otherNote, setOtherNote] = useState('');

  const isOther = selectedCode === 'other';
  const trimmedNote = otherNote.trim();
  const otherInvalid = isOther && trimmedNote.length < OTHER_MIN_CHARS;
  const canSubmit = Boolean(selectedCode) && !otherInvalid && !loading;

  const handleConfirm = () => {
    if (!canSubmit) return;
    const selectedLabel = CANCEL_REASONS.find((r) => r.code === selectedCode)?.label;
    onConfirm({
      reasonCode: selectedCode,
      note: isOther ? trimmedNote : selectedLabel,
    });
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Pressable style={styles.backdropTap} onPress={onClose} />
        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) }]}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <Text style={styles.title}>{title ?? t('cancelRideQ')}</Text>
            <Pressable accessibilityRole="button" onPress={onClose} hitSlop={8}>
              <Text style={styles.closeText}>{t('keepRide')}</Text>
            </Pressable>
          </View>
          <Text style={styles.subtitle}>Please tell us why you are cancelling so we can improve.</Text>
          <Text style={styles.policyNote}>
            {policyNote ||
              'Cancellation fees depend on ride stage and zone policy. Any applicable fee is calculated by the server before refund.'}
          </Text>

          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.list}>
            <View style={styles.reasonGrid}>
            {CANCEL_REASONS.map((reason) => {
              const active = selectedCode === reason.code;
              return (
                <Pressable
                  key={reason.code}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: active }}
                  onPress={() => setSelectedCode(reason.code)}
                  style={[styles.reasonRow, active && styles.reasonRowActive]}
                >
                  <View style={[styles.radio, active && styles.radioActive]}>
                    {active ? <View style={styles.radioDot} /> : null}
                  </View>
                  <Text style={[styles.reasonText, active && styles.reasonTextActive]} numberOfLines={2}>
                    {reason.label}
                  </Text>
                </Pressable>
              );
            })}
            </View>

            {isOther ? (
              <View style={styles.otherBox}>
                <TextInput
                  accessibilityLabel="Describe your cancellation reason"
                  multiline
                  numberOfLines={3}
                  maxLength={500}
                  value={otherNote}
                  onChangeText={setOtherNote}
                  placeholder="Describe your reason (minimum 25 characters)..."
                  placeholderTextColor={p.outline}
                  style={styles.otherInput}
                  textAlignVertical="top"
                />
                <View style={styles.counterRow}>
                  <Text style={[styles.counterText, otherInvalid && styles.counterWarn]}>
                    {otherInvalid
                      ? `Minimum ${OTHER_MIN_CHARS} characters required`
                      : 'Looks good'}
                  </Text>
                  <Text style={[styles.counterText, otherInvalid && styles.counterWarn]}>
                    {trimmedNote.length} / {OTHER_MIN_CHARS}+
                  </Text>
                </View>
              </View>
            ) : null}
          </ScrollView>

          <Pressable
            accessibilityRole="button"
            disabled={!canSubmit}
            onPress={handleConfirm}
            style={({ pressed }) => [
              styles.confirmBtn,
              !canSubmit && styles.confirmBtnDisabled,
              pressed && canSubmit && { opacity: 0.85 },
            ]}
          >
            <Text style={styles.confirmText}>
              {loading ? t('cancelling') : t('confirmCancel')}
            </Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.48)',
    justifyContent: 'flex-end',
  },
  backdropTap: { flex: 1 },
  sheet: {
    maxHeight: '82%',
    backgroundColor: p.surfaceContainerLowest,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: spacing.pageMargin,
    paddingTop: 8,
    gap: 8,
    ...elevation.floating,
  },
  handle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: p.outlineVariant,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 4,
  },
  title: { fontSize: 18, fontWeight: '800', color: p.onBackground },
  closeText: { fontSize: 13, fontWeight: '700', color: p.primary },
  subtitle: { fontSize: 12, color: p.onSurfaceVariant },
  policyNote: {
    fontSize: 11.5,
    lineHeight: 16,
    color: '#92400E',
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: radii.md,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  list: { gap: 6, paddingVertical: 2 },
  reasonGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 6 },
  reasonRow: {
    width: '48.5%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    backgroundColor: p.surfaceContainerLow,
    paddingHorizontal: 9,
    paddingVertical: 8,
    minHeight: 42,
  },
  reasonRowActive: {
    borderColor: p.primary,
    backgroundColor: '#ECFDF5',
  },
  radio: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 1.75,
    borderColor: p.outline,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioActive: { borderColor: p.primary },
  radioDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: p.primary },
  reasonText: { fontSize: 11.5, fontWeight: '600', color: p.onSurface, flex: 1, lineHeight: 14.5 },
  reasonTextActive: { color: p.primary, fontWeight: '800' },
  otherBox: { gap: 4, marginTop: 2 },
  otherInput: {
    minHeight: 68,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    backgroundColor: '#FFFFFF',
    padding: 9,
    fontSize: 12.5,
    color: p.onSurface,
  },
  counterRow: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 2 },
  counterText: { fontSize: 10.5, fontWeight: '600', color: '#047857' },
  counterWarn: { color: '#B91C1C' },
  confirmBtn: {
    minHeight: 42,
    borderRadius: 10,
    backgroundColor: '#DC2626',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  confirmBtnDisabled: { backgroundColor: '#FCA5A5' },
  confirmText: { fontSize: 14, fontWeight: '800', color: '#FFFFFF' },
});
