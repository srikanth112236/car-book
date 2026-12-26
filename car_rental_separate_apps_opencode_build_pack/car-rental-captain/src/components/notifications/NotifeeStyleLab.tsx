import notifee, { AuthorizationStatus, EventType } from '@notifee/react-native';
import * as Haptics from 'expo-haptics';
import * as Speech from 'expo-speech';
import {
  Bell,
  BellOff,
  CheckCircle2,
  Clock,
  Image as ImageIcon,
  Layers,
  List,
  Maximize2,
  MessageSquare,
  MousePointerClick,
  RefreshCw,
  Settings,
  ShieldAlert,
  Trash2,
  Type,
  Volume2,
} from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import type { RichPushResolvedPayload } from '../../../../wheelhouse-shared/notifications/rich-push';
import {
  ensureRichPushChannels,
  getNotifeeChannelSummary,
  renderRichNotification,
  type ExtendedChannelId,
} from '../../lib/richPushRenderer';
import { colors, fonts, radii } from '../../theme/tokens';

const p = colors.light;

const APP_LOGO = require('../../../assets/icon.png');
const PROMO_BANNER = require('../../../assets/utility/cap_icon_heatmap_fire_dark.jpg');
const ICON_SOS = require('../../../assets/utility/shared_icon_sos_dark.jpg');
const ICON_WALLET = require('../../../assets/utility/shared_icon_wallet_dark.jpg');
const ICON_VAULT = require('../../../assets/utility/cap_icon_payout_vault_dark.jpg');
const ICON_SURGE = require('../../../assets/utility/shared_icon_rain_surge_light.jpg');
const ICON_OK = require('../../../assets/utility/shared_icon_payment_success_light.jpg');

type PresetGroup =
  | 'Advanced (Next-Level)'
  | 'Urgent & Lock Screen'
  | 'Live Trip & Progress'
  | 'Brand & Rich Media'
  | 'Chat & Digest';

type NotifeePreset = {
  id: string;
  group: PresetGroup;
  title: string;
  subtitle: string;
  tag: string;
  accent: string;
  largeIcon?: number;
  picture?: number;
  icon: 'text' | 'big' | 'image' | 'broken' | 'actions' | 'inbox' | 'chat' | 'prog' | 'indet' | 'timer' | 'steps' | 'full' | 'sos';
  payload: RichPushResolvedPayload;
};

const GROUPS: PresetGroup[] = [
  'Advanced (Next-Level)',
  'Urgent & Lock Screen',
  'Live Trip & Progress',
  'Brand & Rich Media',
  'Chat & Digest',
];

const PRESETS: NotifeePreset[] = [
  {
    id: 'looping_offer',
    group: 'Advanced (Next-Level)',
    title: 'Looping Ride Offer (30s)',
    subtitle: 'Continuous ring + auto-cancel timeout at 0s',
    tag: 'loop',
    accent: '#DC2626',
    largeIcon: ICON_SOS,
    icon: 'full',
    payload: {
      eventKey: 'pilot.lab.looping_offer',
      notificationId: 'lab_pilot_loop',
      title: 'INCOMING RIDE · ₹420',
      body: 'Airport Pickup · 1.4 km away · auto-expires in 30s',
      style: 'progress',
      progress: { max: 30, current: 30, variant: 'countdown', countdownSeconds: 30 },
      color: '#04A353',
      channelId: 'ride_alerts',
      priority: 'high',
      sound: 'kwiqdo_ride_alert',
      actions: [
        { id: 'accept', title: 'Accept', intent: 'open_screen' },
        { id: 'dismiss', title: 'Decline', intent: 'dismiss' },
      ],
      meta: {
        loopSound: 'true',
        timeoutAfterMs: '30000',
      },
      deepLink: '/settings/notifee-lab',
    },
  },
  {
    id: 'voice_offer',
    group: 'Advanced (Next-Level)',
    title: 'Hands-Free Voice Offer (TTS)',
    subtitle: 'Speaks fare & pickup aloud while driving',
    tag: 'voice_tts',
    accent: '#0D9488',
    largeIcon: APP_LOGO,
    icon: 'chat',
    payload: {
      eventKey: 'pilot.lab.voice_offer',
      notificationId: 'lab_pilot_voice',
      title: 'Voice Offer · ₹420 Airport',
      body: 'Read aloud via expo-speech · 1.4 km away',
      style: 'big_text',
      htmlBody:
        '<b>₹420 Estimated Fare</b> · Airport T1<br/>Pickup: Jubilee Hills (<b>1.4 km</b>)<br/><i>Spoken aloud hands-free</i>',
      color: '#0D9488',
      channelId: 'ride_alerts',
      priority: 'high',
      sound: 'kwiqdo_ride_alert',
      actions: [
        { id: 'accept', title: 'Accept', intent: 'open_screen' },
        { id: 'dismiss', title: 'Decline', intent: 'dismiss' },
      ],
      meta: { speakText: 'New ride offer. 420 rupees. Airport pickup, 1.4 kilometres away.' },
      deepLink: '/settings/notifee-lab',
    },
  },
  {
    id: 'smart_pin_card',
    group: 'Advanced (Next-Level)',
    title: 'Smart Pickup Card + Bold PIN',
    subtitle: 'Customer name + pickup + bold PIN + 3 actions',
    tag: 'smart_pin',
    accent: '#04A353',
    largeIcon: ICON_OK,
    icon: 'actions',
    payload: {
      eventKey: 'pilot.lab.smart_pin',
      title: 'Pickup Ready · Priya',
      body: 'Gate 2 · Ask for PIN 4829',
      htmlBody:
        '<b>Customer:</b> Priya (4.9★)<br/><b>Verify PIN:</b> <font color="#04A353"><b>4829</b></font> before starting<br/>Payment: <b>UPI Prepaid</b> · No cash needed',
      style: 'big_text',
      color: '#04A353',
      channelId: 'ride_alerts',
      priority: 'high',
      sound: 'kwiqdo_arrived',
      actions: [
        { id: 'call', title: 'Call', intent: 'api_call' },
        { id: 'chat', title: 'Chat', intent: 'open_screen' },
        { id: 'arrived', title: 'Start Trip', intent: 'open_screen' },
      ],
      meta: { channelOverride: 'parcels' },
      deepLink: '/settings/notifee-lab',
    },
  },
  {
    id: 'auto_expire_surge',
    group: 'Advanced (Next-Level)',
    title: 'Auto-Expiring Surge Zone (15s)',
    subtitle: 'Disappears from tray automatically in 15s',
    tag: 'ttl_15s',
    accent: '#D97706',
    largeIcon: ICON_SURGE,
    picture: PROMO_BANNER,
    icon: 'timer',
    payload: {
      eventKey: 'pilot.lab.auto_expire',
      notificationId: 'lab_pilot_flash',
      title: 'Surge +1.4x · Madhapur (15s)',
      body: 'Auto-removes from tray when surge ends — zero stale spam.',
      style: 'image',
      color: '#D97706',
      channelId: 'promos',
      priority: 'high',
      sound: 'kwiqdo_chime',
      actions: [{ id: 'open', title: 'Go Now', intent: 'open_screen' }],
      meta: { timeoutAfterMs: '15000' },
      deepLink: '/settings/notifee-lab',
    },
  },
  {
    id: 'fullscreen',
    group: 'Urgent & Lock Screen',
    title: 'Full-Screen Ride Offer',
    subtitle: 'bypassDnd + sound + wake lock screen',
    tag: 'fullscreen',
    accent: '#DC2626',
    largeIcon: ICON_SOS,
    icon: 'full',
    payload: {
      eventKey: 'pilot.lab.fullscreen',
      title: 'INCOMING RIDE · ₹420',
      body: 'Airport Pickup · 1.4 km away · Accept now',
      style: 'fullscreen',
      color: '#04A353',
      channelId: 'ride_alerts',
      priority: 'high',
      actions: [
        { id: 'accept', title: 'Accept', intent: 'open_screen' },
        { id: 'dismiss', title: 'Decline', intent: 'dismiss' },
      ],
      meta: { channelOverride: 'sos_critical' },
      deepLink: '/settings/notifee-lab',
    },
  },
  {
    id: 'actions',
    group: 'Urgent & Lock Screen',
    title: 'Offer Action Card (3 Buttons)',
    subtitle: 'Accept / View Map / Decline with sound',
    tag: 'actions',
    accent: '#2563EB',
    largeIcon: APP_LOGO,
    icon: 'actions',
    payload: {
      eventKey: 'pilot.lab.actions',
      title: 'Ride Request · ₹245',
      body: 'Hitec City → Gachibowli (4.8 km)',
      style: 'actions',
      color: '#04A353',
      channelId: 'ride_alerts',
      priority: 'high',
      actions: [
        { id: 'accept', title: 'Accept', intent: 'open_screen' },
        { id: 'details', title: 'View Map', intent: 'open_screen' },
        { id: 'dismiss', title: 'Decline', intent: 'dismiss' },
      ],
      deepLink: '/settings/notifee-lab',
    },
  },
  {
    id: 'countdown',
    group: 'Urgent & Lock Screen',
    title: 'Offer Countdown (30s)',
    subtitle: 'Live ticking accept timer',
    tag: 'countdown',
    accent: '#EA580C',
    largeIcon: ICON_SURGE,
    icon: 'timer',
    payload: {
      eventKey: 'pilot.lab.progress_countdown',
      notificationId: 'lab_pilot_timer',
      title: 'Ride Offer Expiring · ₹290',
      body: 'Tap Accept before timer runs out.',
      style: 'progress',
      progress: { max: 30, current: 30, variant: 'countdown', countdownSeconds: 30 },
      color: '#04A353',
      channelId: 'ride_alerts',
      priority: 'high',
      actions: [{ id: 'accept', title: 'Accept', intent: 'open_screen' }],
      deepLink: '/settings/notifee-lab',
    },
  },
  {
    id: 'progress_determinate',
    group: 'Live Trip & Progress',
    title: 'Bonus Progress (75%)',
    subtitle: 'Sticky ongoing 6/8 trips tracker',
    tag: 'ongoing',
    accent: '#16A34A',
    largeIcon: ICON_WALLET,
    icon: 'prog',
    payload: {
      eventKey: 'pilot.lab.progress_determinate',
      notificationId: 'lab_pilot_prog',
      title: 'Weekly Bonus · 6 of 8 Trips',
      body: '2 more trips to unlock ₹600 extra!',
      style: 'progress',
      progress: { max: 100, current: 75, variant: 'determinate' },
      color: '#04A353',
      channelId: 'ride_alerts',
      priority: 'high',
      actions: [{ id: 'dismiss', title: 'Hide', intent: 'dismiss' }],
      meta: { ongoing: 'true' },
      deepLink: '/settings/notifee-lab',
    },
  },
  {
    id: 'progress_indeterminate',
    group: 'Live Trip & Progress',
    title: 'Online · Scanning Zone',
    subtitle: 'Indeterminate animated radar bar',
    tag: 'indeterminate',
    accent: '#6366F1',
    largeIcon: APP_LOGO,
    icon: 'indet',
    payload: {
      eventKey: 'pilot.lab.progress_indeterminate',
      notificationId: 'lab_pilot_online',
      title: 'You Are Online · Scanning',
      body: 'High demand near Madhapur IT Park.',
      style: 'progress',
      progress: { max: 100, current: 0, indeterminate: true, variant: 'indeterminate' },
      color: '#04A353',
      channelId: 'ride_alerts',
      priority: 'high',
      actions: [{ id: 'dismiss', title: 'Hide', intent: 'dismiss' }],
      deepLink: '/settings/notifee-lab',
    },
  },
  {
    id: 'progress_milestones',
    group: 'Live Trip & Progress',
    title: 'Parcel Delivery Milestones',
    subtitle: 'Step dots (● Accept → ○ OTP)',
    tag: 'milestones',
    accent: '#0284C7',
    largeIcon: ICON_OK,
    icon: 'steps',
    payload: {
      eventKey: 'pilot.lab.progress_milestones',
      notificationId: 'lab_pilot_steps',
      title: 'Parcel Delivery #P109',
      body: 'Head to customer drop location.',
      style: 'progress',
      progress: {
        max: 100,
        current: 50,
        variant: 'milestones',
        steps: ['Accept', 'Pickup', 'Drop', 'OTP'],
      },
      color: '#0284C7',
      channelId: 'parcels',
      priority: 'high',
      actions: [],
      deepLink: '/settings/notifee-lab',
    },
  },
  {
    id: 'text',
    group: 'Brand & Rich Media',
    title: 'Brand Compact',
    subtitle: 'Payout icon + instant settlement',
    tag: 'text',
    accent: '#475569',
    largeIcon: ICON_VAULT,
    icon: 'text',
    payload: {
      eventKey: 'pilot.lab.text',
      title: 'Payout Credited · ₹1,840',
      body: 'Instant settlement sent to your bank.',
      style: 'text',
      color: '#04A353',
      channelId: 'system',
      priority: 'default',
      actions: [],
      deepLink: '/settings/notifee-lab',
    },
  },
  {
    id: 'big_text',
    group: 'Brand & Rich Media',
    title: 'Rich Offer Breakdown',
    subtitle: 'Expandable bold/colored HTML details',
    tag: 'big_text',
    accent: '#059669',
    largeIcon: ICON_WALLET,
    icon: 'big',
    payload: {
      eventKey: 'pilot.lab.big_text',
      title: 'New Ride Offer · ₹310 Est.',
      body: 'Expand for pickup, drop & surge.',
      htmlBody:
        '<b>Pickup:</b> Jubilee Hills (1.2 km)<br/><b>Drop:</b> RGIA Airport T1 (26.4 km)<br/>Surge: <font color="#04A353"><b>+1.2x High Demand</b></font> · UPI',
      style: 'big_text',
      color: '#04A353',
      channelId: 'ride_alerts',
      priority: 'high',
      actions: [],
      deepLink: '/settings/notifee-lab',
    },
  },
  {
    id: 'image',
    group: 'Brand & Rich Media',
    title: 'Banner Incentive Hero',
    subtitle: 'Bundled Pilot artwork (zero network fail)',
    tag: 'big_picture',
    accent: '#7C3AED',
    largeIcon: ICON_SURGE,
    picture: PROMO_BANNER,
    icon: 'image',
    payload: {
      eventKey: 'pilot.lab.image',
      title: 'Weekend Peak Bonus · +₹600',
      body: 'Complete 8 rides between 6 PM and 11 PM.',
      style: 'image',
      color: '#04A353',
      channelId: 'promos',
      priority: 'default',
      actions: [{ id: 'open', title: 'View Target', intent: 'open_screen' }],
      deepLink: '/settings/notifee-lab',
    },
  },
  {
    id: 'image_fallback',
    group: 'Brand & Rich Media',
    title: 'Broken Image Fallback',
    subtitle: 'Verifies alert still fires with sound',
    tag: 'fallback',
    accent: '#D97706',
    largeIcon: APP_LOGO,
    icon: 'broken',
    payload: {
      eventKey: 'pilot.lab.image_fallback',
      title: 'Fallback Test (Bad Image URL)',
      body: 'If you heard sound + saw logo, fallback works.',
      style: 'image',
      imageUrl: 'https://invalid.local/does-not-exist.png',
      color: '#04A353',
      channelId: 'system',
      priority: 'default',
      actions: [],
      deepLink: '/settings/notifee-lab',
    },
  },
  {
    id: 'messaging',
    group: 'Chat & Digest',
    title: 'Chat + Inline Quick Reply',
    subtitle: 'Native Android conversation with Reply box',
    tag: 'messaging',
    accent: '#0D9488',
    largeIcon: APP_LOGO,
    icon: 'chat',
    payload: {
      eventKey: 'pilot.lab.messaging',
      title: 'Customer (Priya)',
      body: 'I am wearing a green kurta near Tower B.',
      style: 'messaging',
      color: '#0D9488',
      channelId: 'chat_messages',
      priority: 'high',
      actions: [{ id: 'reply', title: 'Reply', intent: 'api_call' }],
      deepLink: '/settings/notifee-lab',
    },
  },
  {
    id: 'inbox',
    group: 'Chat & Digest',
    title: 'Shift Digest Stack',
    subtitle: 'Multi-line daily trips & earnings summary',
    tag: 'inbox',
    accent: '#0891B2',
    largeIcon: ICON_VAULT,
    icon: 'inbox',
    payload: {
      eventKey: 'pilot.lab.inbox',
      title: 'Daily Shift Summary (4 items)',
      body: 'Expand for today summary.',
      style: 'inbox',
      inboxLines: [
        '6 trips completed · ₹1,480 earned',
        'Fee slab unlocked: 4% Bronze',
        'Bonus progress: 6/8 rides done',
        'Zero cancellations today!',
      ],
      color: '#04A353',
      channelId: 'system',
      priority: 'default',
      actions: [],
      deepLink: '/settings/notifee-lab',
    },
  },
];

const CHANNELS: { id: ExtendedChannelId; label: string; color: string }[] = [
  { id: 'ride_alerts', label: 'Ride (custom)', color: '#04A353' },
  { id: 'chat_messages', label: 'Chat (pop)', color: '#0D9488' },
  { id: 'parcels', label: 'Parcel (bell)', color: '#0284C7' },
  { id: 'sos_critical', label: 'SOS (alarm)', color: '#DC2626' },
  { id: 'promos', label: 'Bonus (chime)', color: '#D97706' },
  { id: 'system', label: 'Payout (chime)', color: '#475569' },
  { id: 'system_default', label: 'Default fallback', color: '#64748B' },
];

function renderIcon(kind: NotifeePreset['icon'], color: string) {
  switch (kind) {
    case 'text':
      return <Type color={color} size={17} strokeWidth={2.2} />;
    case 'big':
      return <List color={color} size={17} strokeWidth={2.2} />;
    case 'image':
      return <ImageIcon color={color} size={17} strokeWidth={2.2} />;
    case 'broken':
      return <BellOff color={color} size={17} strokeWidth={2.2} />;
    case 'actions':
      return <MousePointerClick color={color} size={17} strokeWidth={2.2} />;
    case 'inbox':
      return <Layers color={color} size={17} strokeWidth={2.2} />;
    case 'chat':
      return <MessageSquare color={color} size={17} strokeWidth={2.2} />;
    case 'timer':
      return <Clock color={color} size={17} strokeWidth={2.2} />;
    case 'full':
      return <Maximize2 color={color} size={17} strokeWidth={2.2} />;
    case 'sos':
      return <ShieldAlert color={color} size={17} strokeWidth={2.2} />;
    default:
      return <RefreshCw color={color} size={17} strokeWidth={2.2} />;
  }
}

export function NotifeeStyleLab() {
  const [authorized, setAuthorized] = useState<boolean | null>(null);
  const [delay4s, setDelay4s] = useState(false);
  const [channelInfo, setChannelInfo] = useState<string>('Checking channels…');
  const [lastEvent, setLastEvent] = useState<string>('Tap any design below. v3 channels use custom .wav tones (after APK rebuild).');
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  const refreshStatus = async (forceChannels = false) => {
    await ensureRichPushChannels(forceChannels);
    const settings = await notifee.getNotificationSettings();
    const ok =
      settings.authorizationStatus === AuthorizationStatus.AUTHORIZED ||
      settings.authorizationStatus === AuthorizationStatus.PROVISIONAL;
    setAuthorized(ok);
    const list = await getNotifeeChannelSummary();
    const withSound = list.filter((c) => Boolean(c.sound)).length;
    setChannelInfo(`${list.length} v3 channels · ${withSound} with sound`);
    return ok;
  };

  useEffect(() => {
    void refreshStatus(true);
    const unsub = notifee.onForegroundEvent(({ type, detail }) => {
      if (type === EventType.PRESS) {
        setLastEvent(`Body tapped · ${detail.notification?.data?.eventKey ?? 'unknown'}`);
      } else if (type === EventType.ACTION_PRESS) {
        const actionId = detail.pressAction?.id ?? 'unknown';
        const reply = detail.input ? ` · Reply: "${detail.input}"` : '';
        setLastEvent(`Action "${actionId}"${reply}`);
        if (actionId === 'dismiss' && detail.notification?.id) {
          void notifee.cancelNotification(detail.notification.id);
        }
      }
    });
    return () => {
      unsub();
      timersRef.current.forEach(clearTimeout);
    };
  }, []);

  const requestPerm = async () => {
    const res = await notifee.requestPermission();
    const ok =
      res.authorizationStatus === AuthorizationStatus.AUTHORIZED ||
      res.authorizationStatus === AuthorizationStatus.PROVISIONAL;
    setAuthorized(ok);
    setLastEvent(ok ? 'Permission granted. Sound enabled on v3 channels.' : 'Permission denied. Enable in Settings.');
  };

  const firePreset = async (preset: NotifeePreset) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    const ok = await refreshStatus(false);
    if (!ok) await requestPerm();

    const run = async () => {
      try {
        const id = await renderRichNotification(
          {
            pushEngine: 'notifee_v2',
            richPayload: JSON.stringify(preset.payload),
          },
          {
            largeIconOverride: preset.largeIcon ?? APP_LOGO,
            pictureOverride: preset.picture,
          },
        );
        if (preset.payload.meta?.speakText) {
          Speech.stop();
          Speech.speak(preset.payload.meta.speakText, { rate: 0.98, pitch: 1.0 });
        }
        setLastEvent(id ? `Sent "${preset.title}" (${preset.tag}).` : `Skipped "${preset.title}".`);
      } catch (err: any) {
        setLastEvent(`FAILED "${preset.title}": ${String(err?.message ?? err)}`);
      }
    };

    if (delay4s) {
      setLastEvent(`Scheduled "${preset.title}" in 4s — lock phone now.`);
      timersRef.current.push(setTimeout(() => void run(), 4000));
    } else {
      await run();
    }
  };

  const fireLiveUpdateSequence = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
    const steps = [
      { current: 20, title: 'Step 1/3 · Offer Received', body: 'Evaluating pickup distance…' },
      { current: 60, title: 'Step 2/3 · Heading to Pickup', body: 'ETA 3 mins · Customer waiting.' },
      { current: 100, title: 'Step 3/3 · Trip Started', body: 'Drive safely to Airport T1.' },
    ];
    setLastEvent('Running live update (same notificationId) over 4s…');
    steps.forEach((s, idx) => {
      timersRef.current.push(
        setTimeout(() => {
          void renderRichNotification(
            {
              pushEngine: 'notifee_v2',
              richPayload: JSON.stringify({
                eventKey: 'pilot.lab.live_sequence',
                notificationId: 'lab_pilot_live_seq',
                title: s.title,
                body: s.body,
                style: 'progress',
                progress: { max: 100, current: s.current, variant: 'determinate' },
                color: '#04A353',
                channelId: 'ride_alerts',
                priority: 'high',
                actions: [],
                meta: { ongoing: idx < 2 ? 'true' : 'false' },
              } satisfies RichPushResolvedPayload),
            },
            { largeIconOverride: APP_LOGO },
          );
          if (idx === steps.length - 1) {
            setLastEvent('Live update finished — check tray (1 sticky card updated in place).');
          }
        }, idx * 2000),
      );
    });
  };

  const fireChannel = (ch: (typeof CHANNELS)[number]) => {
    void renderRichNotification(
      {
        pushEngine: 'notifee_v2',
        richPayload: JSON.stringify({
          eventKey: `pilot.lab.channel.${ch.id}`,
          title: `Sound Check · ${ch.label}`,
          body: `Channel "${ch.id}_v3" sound check (rebuild APK for custom .wav).`,
          style: 'text',
          color: ch.color,
          channelId: ch.id === 'sos_critical' || ch.id === 'system_default' ? 'system' : ch.id,
          priority: 'high',
          ...(ch.id === 'system_default' ? { sound: 'default' } : {}),
          actions: [],
          meta: { channelOverride: ch.id },
        } satisfies RichPushResolvedPayload),
      },
      { largeIconOverride: APP_LOGO },
    )
      .then(() => setLastEvent(`Sound check sent on ${ch.id}_v3.`))
      .catch((e) => setLastEvent(`Channel error: ${String(e?.message ?? e)}`));
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.heroCard}>
        <View style={styles.heroTop}>
          <Image source={APP_LOGO} style={styles.logo} />
          <View style={styles.heroCopy}>
            <Text style={styles.heroTitle}>Kwiqdo Pilot Notifee Lab</Text>
            <Text style={styles.heroSub}>{channelInfo}</Text>
          </View>
          <View style={[styles.badge, authorized ? styles.badgeOk : styles.badgeWarn]}>
            <Text style={styles.badgeText}>{authorized ? 'READY' : 'OFF'}</Text>
          </View>
        </View>

        <Text style={styles.eventBox}>{lastEvent}</Text>

        <View style={styles.controlsRow}>
          <View style={styles.delayRow}>
            <Text style={styles.delayLabel}>4s delay</Text>
            <Switch value={delay4s} onValueChange={setDelay4s} />
          </View>
          <View style={styles.btnPair}>
            <Pressable
              onPress={() => void refreshStatus(true)}
              style={({ pressed }) => [styles.actionPill, pressed && styles.pressed]}
            >
              <Volume2 color="#051610" size={14} strokeWidth={2.4} />
              <Text style={styles.actionPillText}>Fix Sound</Text>
            </Pressable>
            <Pressable
              onPress={() => void notifee.openNotificationSettings()}
              style={({ pressed }) => [styles.ghostPill, pressed && styles.pressed]}
            >
              <Settings color="#FFFFFF" size={14} strokeWidth={2.2} />
            </Pressable>
            <Pressable
              onPress={() => void notifee.cancelAllNotifications().then(() => setLastEvent('Cleared all notifications.'))}
              style={({ pressed }) => [styles.clearPill, pressed && styles.pressed]}
            >
              <Trash2 color="#FCA5A5" size={14} strokeWidth={2.2} />
            </Pressable>
          </View>
        </View>
        {!authorized ? (
          <Pressable onPress={() => void requestPerm()} style={styles.allowBtn}>
            <Bell color="#051610" size={15} strokeWidth={2.4} />
            <Text style={styles.allowText}>Allow Notification Permission</Text>
          </Pressable>
        ) : null}
      </View>

      {GROUPS.map((group) => (
        <View key={group} style={styles.groupWrap}>
          <Text style={styles.sectionTitle}>{group}</Text>
          <View style={styles.stack}>
            {PRESETS.filter((item) => item.group === group).map((preset) => (
              <Pressable
                key={preset.id}
                accessibilityRole="button"
                onPress={() => void firePreset(preset)}
                style={({ pressed }) => [styles.card, pressed && styles.pressed]}
              >
                <View style={[styles.iconBox, { backgroundColor: `${preset.accent}18` }]}>
                  {renderIcon(preset.icon, preset.accent)}
                </View>
                <View style={styles.cardCopy}>
                  <View style={styles.titleRow}>
                    <Text style={styles.cardTitle}>{preset.title}</Text>
                    <View style={styles.tagPill}>
                      <Text style={styles.tagText}>{preset.tag}</Text>
                    </View>
                  </View>
                  <Text style={styles.cardSub}>{preset.subtitle}</Text>
                </View>
                <View style={styles.firePill}>
                  <Text style={styles.fireText}>Send</Text>
                </View>
              </Pressable>
            ))}
          </View>
        </View>
      ))}

      <Pressable
        accessibilityRole="button"
        onPress={fireLiveUpdateSequence}
        style={({ pressed }) => [styles.liveBtn, pressed && styles.pressed]}
      >
        <CheckCircle2 color="#051610" size={16} strokeWidth={2.4} />
        <Text style={styles.liveBtnText}>Run Live In-Place Update (20% → 60% → 100%)</Text>
      </Pressable>

      <Text style={styles.sectionTitle}>Channel Sound Check (v3 custom + default)</Text>
      <View style={styles.chipRow}>
        {CHANNELS.map((ch) => (
          <Pressable
            key={ch.id}
            onPress={() => fireChannel(ch)}
            style={({ pressed }) => [styles.channelChip, { borderColor: `${ch.color}55` }, pressed && styles.pressed]}
          >
            <View style={[styles.dot, { backgroundColor: ch.color }]} />
            <Text style={styles.channelText}>{ch.label}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 12 },
  heroCard: {
    backgroundColor: '#051610',
    borderRadius: radii.xl,
    padding: 14,
    gap: 10,
  },
  heroTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  logo: { width: 42, height: 42, borderRadius: 12 },
  heroCopy: { flex: 1, gap: 1 },
  heroTitle: { fontFamily: fonts.extrabold, fontSize: 15, color: '#FFFFFF' },
  heroSub: { fontFamily: fonts.medium, fontSize: 11.5, color: '#A7F3D0' },
  badge: { borderRadius: radii.full, paddingHorizontal: 9, paddingVertical: 4 },
  badgeOk: { backgroundColor: 'rgba(16,185,129,0.28)' },
  badgeWarn: { backgroundColor: 'rgba(245,158,11,0.3)' },
  badgeText: { fontFamily: fonts.extrabold, fontSize: 9.5, color: '#FFFFFF', letterSpacing: 0.6 },
  eventBox: {
    fontFamily: fonts.medium,
    fontSize: 11.5,
    color: '#D1FAE5',
    backgroundColor: 'rgba(255,255,255,0.08)',
    padding: 9,
    borderRadius: 10,
  },
  controlsRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  delayRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  delayLabel: { fontFamily: fonts.semibold, fontSize: 12, color: '#FFFFFF' },
  btnPair: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  actionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#9FFDD3',
    borderRadius: radii.full,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  actionPillText: { fontFamily: fonts.extrabold, fontSize: 11, color: '#051610' },
  ghostPill: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearPill: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(220,38,38,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  allowBtn: {
    minHeight: 42,
    borderRadius: radii.full,
    backgroundColor: '#9FFDD3',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  allowText: { fontFamily: fonts.extrabold, fontSize: 12.5, color: '#051610' },
  groupWrap: { gap: 7 },
  sectionTitle: { fontFamily: fonts.extrabold, fontSize: 13, color: p.onSurface, marginTop: 2 },
  stack: { gap: 8 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FFFFFF',
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    padding: 12,
  },
  iconBox: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardCopy: { flex: 1, gap: 2 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  cardTitle: { fontFamily: fonts.extrabold, fontSize: 13, color: p.onSurface },
  tagPill: { backgroundColor: '#F1F5F9', borderRadius: 6, paddingHorizontal: 5, paddingVertical: 1 },
  tagText: { fontFamily: fonts.bold, fontSize: 9.5, color: '#475569' },
  cardSub: { fontFamily: fonts.regular, fontSize: 11.2, color: p.onSurfaceVariant },
  firePill: {
    backgroundColor: '#051610',
    borderRadius: radii.full,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  fireText: { fontFamily: fonts.extrabold, fontSize: 11, color: '#9FFDD3' },
  liveBtn: {
    minHeight: 48,
    borderRadius: radii.full,
    backgroundColor: '#9FFDD3',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  liveBtnText: { fontFamily: fonts.extrabold, fontSize: 12.5, color: '#051610' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, paddingBottom: 20 },
  channelChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderRadius: radii.full,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  channelText: { fontFamily: fonts.bold, fontSize: 11.5, color: p.onSurface },
  pressed: { opacity: 0.82, transform: [{ scale: 0.99 }] },
});
