import * as Haptics from 'expo-haptics';
import { BellRing, Check, Volume2, VolumeX } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  ALERT_SOUND_PROFILES,
  getAlertSoundProfile,
  setAlertSoundProfile,
  type AlertSoundProfileId,
} from '../lib/alertSoundPref';
import { playRideSound } from '../lib/rideSounds';
import { colors, fonts, radii } from '../theme/tokens';

const p = colors.light;

/**
 * Lets captains choose and preview their preferred incoming-trip alert
 * sound/vibration style. Saved locally with SecureStore and applied to every
 * trip alert fired by `playRideSound`.
 */
export function AlertSoundPicker() {
  const [selected, setSelected] = useState<AlertSoundProfileId>('default');

  useEffect(() => {
    void getAlertSoundProfile().then(setSelected);
  }, []);

  const choose = async (id: AlertSoundProfileId) => {
    setSelected(id);
    await setAlertSoundProfile(id);
    void Haptics.selectionAsync().catch(() => undefined);
    void playRideSound('offer_received', {
      title: 'Pilot alert style updated',
      body: 'Kwiqdo Pilot will use this alert for incoming trips.',
    });
  };

  return (
    <View style={styles.card}>
      <View style={styles.headRow}>
        <BellRing color={p.primary} size={16} strokeWidth={2.4} />
        <Text style={styles.title}>Trip Alert Tone & Vibration</Text>
      </View>
      <Text style={styles.sub}>Tap any option to preview and apply for incoming rides.</Text>

      <View style={styles.list}>
        {ALERT_SOUND_PROFILES.map((item) => {
          const active = item.id === selected;
          const Icon = item.silent ? VolumeX : Volume2;
          return (
            <Pressable
              key={item.id}
              accessibilityRole="radio"
              accessibilityState={{ checked: active }}
              onPress={() => void choose(item.id)}
              style={({ pressed }) => [
                styles.row,
                active && styles.rowActive,
                pressed && styles.pressed,
              ]}
            >
              <View style={[styles.iconWrap, active && styles.iconWrapActive]}>
                <Icon color={active ? '#FFFFFF' : p.primary} size={15} strokeWidth={2.3} />
              </View>
              <View style={styles.copy}>
                <Text style={[styles.label, active && styles.labelActive]}>{item.label}</Text>
                <Text style={styles.itemSub} numberOfLines={1}>
                  {item.subtitle}
                </Text>
              </View>
              {active ? <Check color={p.primary} size={17} strokeWidth={2.8} /> : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    gap: 8,
    marginTop: 12,
    marginBottom: 12,
  },
  headRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  title: {
    fontFamily: fonts.bold,
    fontSize: 14.5,
    color: '#0F172A',
  },
  sub: {
    fontFamily: fonts.medium,
    fontSize: 12,
    color: p.onSurfaceVariant,
  },
  list: {
    gap: 8,
    marginTop: 2,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 11,
    paddingVertical: 10,
  },
  rowActive: {
    borderColor: p.primary,
    backgroundColor: '#ECFDF5',
  },
  pressed: { opacity: 0.8 },
  iconWrap: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#D1FAE5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconWrapActive: {
    backgroundColor: p.primary,
  },
  copy: {
    flex: 1,
    gap: 1,
  },
  label: {
    fontFamily: fonts.bold,
    fontSize: 13,
    color: '#0F172A',
  },
  labelActive: {
    color: '#065F46',
  },
  itemSub: {
    fontFamily: fonts.medium,
    fontSize: 11,
    color: p.onSurfaceVariant,
  },
});
