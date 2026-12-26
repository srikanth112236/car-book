import { FlashList } from '@shopify/flash-list';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Location from 'expo-location';
import { router, useLocalSearchParams } from 'expo-router';
import {
  ArrowUpRight,
  ChevronLeft,
  MapPin,
  Navigation,
  Send,
} from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { API_BASE, api, getAccessToken, newIdempotencyKey } from '../../api/client';
import { playRideSound } from '../../lib/rideSounds';
import { CaptainRealtimeClient } from '../../realtime/ridesRealtimeClient';
import { colors, fonts, radii } from '../../theme/tokens';
import { useCaptainI18n } from '../../lib/language';

type ChatMessage = {
  id?: string;
  messageId?: string;
  senderRole: string;
  text: string;
  createdAt?: string;
};

const CAPTAIN_QUICK_REPLIES = [
  'On my way to pickup',
  'Arriving in 2 mins',
  'Reached pickup point',
  'Please share OTP',
];

const MAPS_URL_RE = /(https:\/\/(?:maps\.google\.com|www\.google\.com\/maps)[^\s]+)/i;

function extractMapsUrl(text: string): string | null {
  const m = String(text || '').match(MAPS_URL_RE);
  return m ? m[1] : null;
}

function formatTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function TypingDots() {
  const dots = useMemo(
    () => [new Animated.Value(0.3), new Animated.Value(0.3), new Animated.Value(0.3)],
    [],
  );

  useEffect(() => {
    const pulse = (val: Animated.Value, delay: number) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(delay),
          Animated.timing(val, { toValue: 1, duration: 300, useNativeDriver: true }),
          Animated.timing(val, { toValue: 0.3, duration: 300, useNativeDriver: true }),
        ]),
      );
    const animations = dots.map((val, index) => pulse(val, index * 160));
    animations.forEach((anim) => anim.start());
    return () => {
      animations.forEach((anim) => anim.stop());
    };
  }, [dots]);

  return (
    <View style={styles.typingPill}>
      <Text style={styles.typingLabel}>Typing</Text>
      {dots.map((v, i) => (
        <Animated.View key={i} style={[styles.typingDot, { opacity: v }]} />
      ))}
    </View>
  );
}

export default function CaptainRideChatScreen() {
  const { t } = useCaptainI18n();
  const { rideId } = useLocalSearchParams<{ rideId: string }>();
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [sharingLoc, setSharingLoc] = useState(false);
  const [conn, setConn] = useState<'live' | 'reconnecting' | 'offline'>('reconnecting');
  const listRef = useRef<any>(null);
  const lastMsgIdRef = useRef<string | null>(null);

  const { data: messages = [] } = useQuery<ChatMessage[]>({
    queryKey: ['captain-chat', rideId],
    enabled: Boolean(rideId),
    refetchInterval: conn === 'live' ? 5000 : 1800,
    queryFn: async () => {
      const raw = await api<any>(`/rider/rides/${rideId}/chat`).catch(() => ({ messages: [] }));
      return Array.isArray(raw) ? raw : Array.isArray(raw?.messages) ? raw.messages : [];
    },
  });

  // Real-time Socket.IO subscription for instant incoming chat sync.
  useEffect(() => {
    if (!rideId) return;
    const origin = API_BASE.replace(/\/api\/v1\/?$/, '');
    const client = new CaptainRealtimeClient(
      origin,
      getAccessToken,
      {
        onLifecycleEvent: () => {
          void qc.invalidateQueries({ queryKey: ['captain-chat', rideId] });
        },
        onGapDetected: () => {
          void qc.invalidateQueries({ queryKey: ['captain-chat', rideId] });
        },
        onConnectionChange: setConn,
      },
    );
    client.connectAndSubscribe(rideId, 0);
    return () => {
      client.disconnect();
    };
  }, [rideId, qc]);

  useEffect(() => {
    if (!messages.length) return;
    const last = messages[messages.length - 1];
    const id = last.messageId || last.id || `${messages.length}-${last.text}`;
    const isMine = last.senderRole === 'rider' || last.senderRole === 'captain';
    if (lastMsgIdRef.current && lastMsgIdRef.current !== id && !isMine) {
      const isLoc = Boolean(extractMapsUrl(last.text));
      void playRideSound('chat', {
        title: isLoc ? 'Customer shared live pin' : 'Customer sent a message',
        body: isLoc ? 'Tap to navigate in Google Maps.' : last.text.slice(0, 80),
      });
    }
    lastMsgIdRef.current = id;
    setTimeout(() => {
      listRef.current?.scrollToEnd?.({ animated: true });
    }, 60);
  }, [messages]);

  const sendMutation = useMutation({
    mutationFn: (bodyText: string) =>
      api(`/rider/rides/${rideId}/chat`, {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: { text: bodyText },
      }),
    onMutate: async (bodyText) => {
      setText('');
      await qc.cancelQueries({ queryKey: ['captain-chat', rideId] });
      const prev = qc.getQueryData<ChatMessage[]>(['captain-chat', rideId]) ?? [];
      qc.setQueryData<ChatMessage[]>(['captain-chat', rideId], [
        ...prev,
        {
          messageId: `temp_${Date.now()}`,
          senderRole: 'rider',
          text: bodyText,
          createdAt: new Date().toISOString(),
        },
      ]);
      return { prev };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(['captain-chat', rideId], ctx.prev);
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['captain-chat', rideId] });
    },
  });

  const send = () => {
    const trimmed = text.trim();
    if (!trimmed || sendMutation.isPending) return;
    sendMutation.mutate(trimmed);
  };

  const shareLiveLocation = async () => {
    if (sharingLoc || sendMutation.isPending) return;
    setSharingLoc(true);
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== 'granted') {
        Alert.alert('Location needed', 'Enable location permission to share your live location.');
        return;
      }
      const pos = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      }).catch(() => Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
      const lat = pos.coords.latitude.toFixed(6);
      const lng = pos.coords.longitude.toFixed(6);
      const url = `https://maps.google.com/?q=${lat},${lng}`;
      sendMutation.mutate(`My live location: ${url}`);
    } catch {
      Alert.alert('Location unavailable', 'Could not read GPS right now. Try again shortly.');
    } finally {
      setSharingLoc(false);
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 4 : 0}
      >
        <View style={styles.topBar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Go back"
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/home'))}
            style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
          >
            <ChevronLeft color="#0E1A14" size={22} strokeWidth={2.4} />
          </Pressable>
          <View style={styles.headerCopy}>
            <Text style={styles.headerTitle}>{t('chatWithCustomer')}</Text>
            <Text style={styles.headerSub}>
              {conn === 'live' ? 'Live sync active' : 'Syncing messages…'}
            </Text>
          </View>
          <View style={[styles.livePill, conn !== 'live' && styles.livePillWarn]}>
            <View style={[styles.liveDot, conn !== 'live' && styles.liveDotWarn]} />
            <Text style={[styles.liveText, conn !== 'live' && styles.liveTextWarn]}>
              {conn === 'live' ? 'LIVE' : 'SYNC'}
            </Text>
          </View>
        </View>

        <View style={styles.chatArea}>
          <View pointerEvents="none" style={styles.watermarkLayer}>
            {[0, 1, 2, 3, 4, 5].map((row) => (
              <View key={row} style={styles.watermarkRow}>
                <Text style={styles.watermarkText}>Kwiqdo</Text>
                <Text style={styles.watermarkText}>Kwiqdo</Text>
                <Text style={styles.watermarkText}>Kwiqdo</Text>
              </View>
            ))}
          </View>
          <FlashList
            ref={listRef}
            data={messages}
            keyboardShouldPersistTaps="handled"
            keyExtractor={(item: ChatMessage, idx) => item.messageId || item.id || `${idx}`}
            contentContainerStyle={styles.list}
            renderItem={({ item }: { item: ChatMessage }) => {
              const mine = item.senderRole === 'rider' || item.senderRole === 'captain';
              const mapsUrl = extractMapsUrl(item.text);
              const time = formatTime(item.createdAt);
              return (
                <View style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleOther]}>
                  {mapsUrl ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => void Linking.openURL(mapsUrl)}
                      style={styles.locCard}
                    >
                      <View style={styles.locRow}>
                        <Navigation color={mine ? '#FEFFFE' : p.primary} size={16} strokeWidth={2.3} />
                        <Text style={[styles.locTitle, mine && styles.locTitleMine]}>
                          {mine ? 'Shared your live pin' : 'Customer live pickup pin'}
                        </Text>
                      </View>
                      <View style={styles.locOpenRow}>
                        <Text style={[styles.locOpenText, mine && styles.locOpenTextMine]}>
                          Navigate in Google Maps
                        </Text>
                        <ArrowUpRight color={mine ? '#A7F3D0' : p.primary} size={14} strokeWidth={2.4} />
                      </View>
                    </Pressable>
                  ) : (
                    <Text style={[styles.msgText, mine && styles.msgTextMine]}>{item.text}</Text>
                  )}
                  {time ? (
                    <Text style={[styles.timeText, mine && styles.timeTextMine]}>{time}</Text>
                  ) : null}
                </View>
              );
            }}
          />
        </View>

        {text.trim().length > 0 ? <TypingDots /> : null}

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipsScroll}
          style={{ flexGrow: 0 }}
        >
          {CAPTAIN_QUICK_REPLIES.map((qr) => (
            <Pressable
              key={qr}
              accessibilityRole="button"
              disabled={sendMutation.isPending}
              onPress={() => sendMutation.mutate(qr)}
              style={({ pressed }) => [styles.chip, pressed && styles.pressed]}
            >
              <Text style={styles.chipText}>{qr}</Text>
            </Pressable>
          ))}
        </ScrollView>

        <View style={styles.composer}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Share live location"
            disabled={sharingLoc || sendMutation.isPending}
            onPress={() => void shareLiveLocation()}
            style={({ pressed }) => [styles.locBtn, pressed && styles.pressed]}
          >
            {sharingLoc ? (
              <ActivityIndicator size="small" color={p.primary} />
            ) : (
              <MapPin color={p.primary} size={19} strokeWidth={2.3} />
            )}
          </Pressable>
          <TextInput
            accessibilityLabel="Chat message"
            value={text}
            onChangeText={setText}
            onSubmitEditing={send}
            returnKeyType="send"
            placeholder="Message customer…"
            placeholderTextColor="#5C6C64"
            style={styles.input}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send message"
            disabled={!text.trim() || sendMutation.isPending}
            onPress={send}
            style={({ pressed }) => [
              styles.sendBtn,
              (!text.trim() || sendMutation.isPending) && styles.sendDisabled,
              pressed && styles.pressed,
            ]}
          >
            <Send color="#FEFFFE" size={17} strokeWidth={2.3} />
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const p = colors.light;
const styles = StyleSheet.create({
  pressed: { opacity: 0.82, transform: [{ scale: 0.97 }] },
  container: { flex: 1, backgroundColor: '#F4F7F5' },
  flex: { flex: 1 },
  chatArea: { flex: 1, position: 'relative', overflow: 'hidden' },
  watermarkLayer: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    justifyContent: 'space-evenly',
    alignItems: 'center',
    transform: [{ rotate: '-22deg' }, { scale: 1.25 }],
  },
  watermarkRow: {
    flexDirection: 'row',
    gap: 32,
  },
  watermarkText: {
    fontFamily: fonts.extrabold,
    fontSize: 16,
    letterSpacing: 1.6,
    color: 'rgba(0, 93, 66, 0.045)',
    textTransform: 'uppercase',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: '#FEFFFE',
    borderBottomWidth: 1,
    borderBottomColor: '#E5ECE7',
  },
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#EEF3F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCopy: { flex: 1 },
  headerTitle: { fontFamily: fonts.extrabold, fontSize: 16.5, color: '#0E1A14' },
  headerSub: { fontFamily: fonts.medium, fontSize: 11.5, color: '#46564E' },
  livePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#ECFDF5',
    borderRadius: radii.full,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  livePillWarn: { backgroundColor: '#FEF3C7', borderColor: '#FDE68A' },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#059669' },
  liveDotWarn: { backgroundColor: '#D97706' },
  liveText: { fontFamily: fonts.extrabold, fontSize: 9.5, color: p.primary, letterSpacing: 0.5 },
  liveTextWarn: { color: '#92400E' },
  list: { paddingHorizontal: 14, paddingTop: 6, paddingBottom: 10 },
  bubble: { maxWidth: '82%', borderRadius: 16, paddingHorizontal: 12, paddingVertical: 8, marginBottom: 8, gap: 3 },
  bubbleMine: { alignSelf: 'flex-end', backgroundColor: p.primary, borderBottomRightRadius: 5 },
  bubbleOther: {
    alignSelf: 'flex-start',
    backgroundColor: '#FEFFFE',
    borderWidth: 1,
    borderColor: '#E5ECE7',
    borderBottomLeftRadius: 5,
  },
  msgText: { fontFamily: fonts.medium, fontSize: 14, lineHeight: 19, color: '#0E1A14' },
  msgTextMine: { color: '#FEFFFE' },
  timeText: { fontFamily: fonts.medium, fontSize: 9.5, color: '#6E7A73', alignSelf: 'flex-end' },
  timeTextMine: { color: 'rgba(255,255,255,0.72)' },
  locCard: { gap: 4, minWidth: 170 },
  locRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  locTitle: { fontFamily: fonts.extrabold, fontSize: 13.5, color: '#0E1A14' },
  locTitleMine: { color: '#FEFFFE' },
  locOpenRow: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  locOpenText: { fontFamily: fonts.bold, fontSize: 12, color: p.primary },
  locOpenTextMine: { color: '#A7F3D0' },
  chipsScroll: { paddingHorizontal: 12, paddingBottom: 7, gap: 7 },
  chip: {
    backgroundColor: '#FEFFFE',
    borderRadius: radii.full,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: '#D6E0D9',
  },
  chipText: { fontFamily: fonts.bold, fontSize: 11.5, color: '#0E1A14' },
  composer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: '#FEFFFE',
    borderTopWidth: 1,
    borderTopColor: '#E5ECE7',
  },
  locBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: {
    fontFamily: fonts.medium,
    flex: 1,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#EEF3F0',
    paddingHorizontal: 14,
    fontSize: 14,
    color: '#0E1A14',
  },
  sendBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#0E1A14',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendDisabled: { opacity: 0.4 },
  typingPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    marginLeft: 14,
    marginBottom: 6,
    backgroundColor: '#FEFFFE',
    borderWidth: 1,
    borderColor: '#E5ECE7',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  typingLabel: { fontFamily: fonts.semibold, fontSize: 11, color: '#46564E', marginRight: 2 },
  typingDot: { width: 5, height: 5, borderRadius: 2.5, backgroundColor: p.primary },
});
