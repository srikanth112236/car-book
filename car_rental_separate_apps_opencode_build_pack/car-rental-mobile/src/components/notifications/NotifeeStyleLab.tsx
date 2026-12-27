import notifee, { AuthorizationStatus, EventType } from '@notifee/react-native';
import * as Haptics from 'expo-haptics';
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
const PROMO_BANNER = require('../../../assets/splash/app_splash_hero_logo_3d.jpg');
const ICON_SOS = require('../../../assets/utility/shared_icon_sos_dark.jpg');
const ICON_WALLET = require('../../../assets/utility/shared_icon_wallet_dark.jpg');
const ICON_PASS = require('../../../assets/utility/mob_icon_ride_pass_dark.jpg');
const ICON_UPI = require('../../../assets/utility/shared_icon_upi_light.jpg');
const ICON_CAL = require('../../../assets/utility/shared_icon_calendar_light.jpg');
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
    title: 'Looping Arrival Call (30s)',
    subtitle: 'loopSound + auto-cancel timeout after 30s',
    tag: 'loop',
    accent: '#DC2626',
    largeIcon: ICON_SOS,
    icon: 'full',
    payload: {
      eventKey: 'lab.looping_arrival',
      notificationId: 'lab_cust_loop',
      title: 'PILOT WAITING · GATE 2',
      body: 'Continuous ring until you answer · auto-stops in 30s',
      style: 'progress',
      progress: { max: 30, current: 30, variant: 'countdown', countdownSeconds: 30 },
      color: '#DC2626',
      channelId: 'ride_alerts',
      priority: 'high',
      sound: 'kwiqdo_urgent_sos',
      actions: [
        { id: 'open', title: 'I Am Coming', intent: 'open_screen' },
        { id: 'dismiss', title: 'Dismiss', intent: 'dismiss' },
      ],
      meta: {
        channelOverride: 'sos_critical',
        loopSound: 'true',
        timeoutAfterMs: '30000',
      },
      deepLink: '/settings/notification-lab',
    },
  },
  {
    id: 'smart_pin_card',
    group: 'Advanced (Next-Level)',
    title: 'Smart Driver Card + Bold PIN',
    subtitle: 'Rating + plate + huge PIN + 3 actions',
    tag: 'smart_pin',
    accent: '#04A353',
    largeIcon: APP_LOGO,
    icon: 'actions',
    payload: {
      eventKey: 'lab.smart_pin',
      title: 'Ravi ★ 4.9 · White Swift',
      body: 'TS 09 AB 4421 · PIN 4829',
      htmlBody:
        '<b>Vehicle:</b> White Swift · <b>TS 09 AB 4421</b><br/><b>Start PIN:</b> <font color="#04A353"><b>4829</b></font> (Share at pickup)<br/>ETA <b>2 min</b> · Rating 4.9★ (1,420 trips)',
      style: 'big_text',
      color: '#04A353',
      channelId: 'ride_alerts',
      priority: 'high',
      sound: 'kwiqdo_arrived',
      actions: [
        { id: 'call', title: 'Call', intent: 'api_call' },
        { id: 'chat', title: 'Chat', intent: 'open_screen' },
        { id: 'share', title: 'Share', intent: 'open_screen' },
      ],
      meta: { channelOverride: 'parcels' },
      deepLink: '/settings/notification-lab',
    },
  },
  {
    id: 'auto_expire_surge',
    group: 'Advanced (Next-Level)',
    title: 'Auto-Expiring Flash Deal (15s)',
    subtitle: 'Disappears from tray automatically in 15s',
    tag: 'ttl_15s',
    accent: '#D97706',
    largeIcon: ICON_PASS,
    picture: PROMO_BANNER,
    icon: 'timer',
    payload: {
      eventKey: 'lab.auto_expire',
      notificationId: 'lab_cust_flash',
      title: 'Flash Offer · ₹50 Off (15s)',
      body: 'Auto-removes from tray when expired — zero stale spam.',
      style: 'image',
      color: '#D97706',
      channelId: 'promos',
      priority: 'high',
      sound: 'kwiqdo_chime',
      actions: [{ id: 'open', title: 'Grab Now', intent: 'open_screen' }],
      meta: { timeoutAfterMs: '15000' },
      deepLink: '/settings/notification-lab',
    },
  },
  {
    id: 'fullscreen',
    group: 'Urgent & Lock Screen',
    title: 'Full-Screen Arrival Alert',
    subtitle: 'bypassDnd + sound + wake lock screen',
    tag: 'fullscreen',
    accent: '#DC2626',
    largeIcon: ICON_SOS,
    icon: 'full',
    payload: {
      eventKey: 'lab.fullscreen',
      title: 'Pilot Arrived · Gate 2',
      body: 'TS 09 AB 4421 is waiting. Share PIN 4829 to start.',
      style: 'fullscreen',
      color: '#DC2626',
      channelId: 'ride_alerts',
      priority: 'high',
      actions: [
        { id: 'open', title: 'Open Ride', intent: 'open_screen' },
        { id: 'dismiss', title: 'Dismiss', intent: 'dismiss' },
      ],
      meta: { channelOverride: 'sos_critical' },
      deepLink: '/settings/notification-lab',
    },
  },
  {
    id: 'actions',
    group: 'Urgent & Lock Screen',
    title: 'Action Card (3 Buttons)',
    subtitle: 'Track / Call / Dismiss with sound',
    tag: 'actions',
    accent: '#2563EB',
    largeIcon: APP_LOGO,
    icon: 'actions',
    payload: {
      eventKey: 'lab.actions',
      title: 'Ride Confirmed · White Swift',
      body: 'Ravi is 3 min away · PIN 4829',
      style: 'actions',
      color: '#04A353',
      channelId: 'ride_alerts',
      priority: 'high',
      actions: [
        { id: 'track', title: 'Track', intent: 'open_screen' },
        { id: 'call', title: 'Call', intent: 'api_call' },
        { id: 'dismiss', title: 'Dismiss', intent: 'dismiss' },
      ],
      deepLink: '/settings/notification-lab',
    },
  },
  {
    id: 'countdown',
    group: 'Urgent & Lock Screen',
    title: 'Countdown Timer (90s)',
    subtitle: 'Live ticking free-wait chronometer',
    tag: 'countdown',
    accent: '#EA580C',
    largeIcon: ICON_CAL,
    icon: 'timer',
    payload: {
      eventKey: 'lab.progress_countdown',
      notificationId: 'lab_cust_timer',
      title: 'Free Waiting Time',
      body: 'Meet your pilot at Pickup Gate 2.',
      style: 'progress',
      progress: { max: 90, current: 90, variant: 'countdown', countdownSeconds: 90 },
      color: '#04A353',
      channelId: 'ride_alerts',
      priority: 'high',
      actions: [{ id: 'open', title: 'I Am Coming', intent: 'open_screen' }],
      deepLink: '/settings/notification-lab',
    },
  },
  {
    id: 'progress_determinate',
    group: 'Live Trip & Progress',
    title: 'Live Trip Progress (60%)',
    subtitle: 'Sticky ongoing ETA progress bar',
    tag: 'ongoing',
    accent: '#16A34A',
    largeIcon: APP_LOGO,
    icon: 'prog',
    payload: {
      eventKey: 'lab.progress_determinate',
      notificationId: 'lab_cust_prog',
      title: 'Pilot En Route · 4 min',
      body: '1.8 km away · TS 09 AB 4421',
      style: 'progress',
      progress: { max: 100, current: 60, variant: 'determinate' },
      color: '#04A353',
      channelId: 'ride_alerts',
      priority: 'high',
      actions: [{ id: 'dismiss', title: 'Hide', intent: 'dismiss' }],
      meta: { ongoing: 'true' },
      deepLink: '/settings/notification-lab',
    },
  },
  {
    id: 'progress_indeterminate',
    group: 'Live Trip & Progress',
    title: 'Searching Nearby Pilot',
    subtitle: 'Indeterminate animated loader bar',
    tag: 'indeterminate',
    accent: '#6366F1',
    largeIcon: APP_LOGO,
    icon: 'indet',
    payload: {
      eventKey: 'lab.progress_indeterminate',
      notificationId: 'lab_cust_search',
      title: 'Finding Nearby Pilot…',
      body: 'Matching best-rated vehicle near you.',
      style: 'progress',
      progress: { max: 100, current: 0, indeterminate: true, variant: 'indeterminate' },
      color: '#04A353',
      channelId: 'ride_alerts',
      priority: 'high',
      actions: [{ id: 'dismiss', title: 'Cancel', intent: 'dismiss' }],
      deepLink: '/settings/notification-lab',
    },
  },
  {
    id: 'progress_milestones',
    group: 'Live Trip & Progress',
    title: 'Milestone Tracker',
    subtitle: 'Step dots (● Booked → ○ Delivered)',
    tag: 'milestones',
    accent: '#0284C7',
    largeIcon: ICON_OK,
    icon: 'steps',
    payload: {
      eventKey: 'lab.progress_milestones',
      notificationId: 'lab_cust_steps',
      title: 'Parcel #P109 In Transit',
      body: 'Picked up from Banjara Hills.',
      style: 'progress',
      progress: {
        max: 100,
        current: 50,
        variant: 'milestones',
        steps: ['Booked', 'Picked', 'Transit', 'Delivered'],
      },
      color: '#0284C7',
      channelId: 'parcels',
      priority: 'high',
      actions: [],
      deepLink: '/settings/notification-lab',
    },
  },
  {
    id: 'text',
    group: 'Brand & Rich Media',
    title: 'Brand Compact',
    subtitle: 'App logo + clean receipt update',
    tag: 'text',
    accent: '#475569',
    largeIcon: ICON_UPI,
    icon: 'text',
    payload: {
      eventKey: 'lab.text',
      title: 'Payment Received · ₹248',
      body: 'Paid via UPI for Ride #KW-4821.',
      style: 'text',
      color: '#04A353',
      channelId: 'system',
      priority: 'default',
      actions: [],
      deepLink: '/settings/notification-lab',
    },
  },
  {
    id: 'big_text',
    group: 'Brand & Rich Media',
    title: 'Rich Detail Card',
    subtitle: 'Expandable bold/colored receipt breakdown',
    tag: 'big_text',
    accent: '#059669',
    largeIcon: ICON_WALLET,
    icon: 'big',
    payload: {
      eventKey: 'lab.big_text',
      title: 'Ride Receipt · You Saved ₹24',
      body: 'Expand to see full fare breakdown.',
      htmlBody:
        '<b>Hitec City → Airport T1</b> (24.2 km · 38 min)<br/>Base ₹180 + Distance ₹92 − <font color="#04A353"><b>Pass ₹24</b></font><br/>Total paid: <b>₹248</b> via UPI',
      style: 'big_text',
      color: '#04A353',
      channelId: 'system',
      priority: 'high',
      actions: [],
      deepLink: '/settings/notification-lab',
    },
  },
  {
    id: 'image',
    group: 'Brand & Rich Media',
    title: 'Banner Promo Hero',
    subtitle: 'Bundled Kwiqdo artwork (zero network fail)',
    tag: 'big_picture',
    accent: '#7C3AED',
    largeIcon: ICON_PASS,
    picture: PROMO_BANNER,
    icon: 'image',
    payload: {
      eventKey: 'lab.image',
      title: 'Kwiqdo Pass · 7-Day Trial ₹1',
      body: 'Zero platform fees + 10% off every ride.',
      style: 'image',
      color: '#04A353',
      channelId: 'promos',
      priority: 'default',
      actions: [{ id: 'open', title: 'Activate Pass', intent: 'open_screen' }],
      deepLink: '/settings/notification-lab',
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
      eventKey: 'lab.image_fallback',
      title: 'Fallback Test (Bad Image URL)',
      body: 'If you heard sound + saw logo, fallback works.',
      style: 'image',
      imageUrl: 'https://invalid.local/does-not-exist.png',
      color: '#04A353',
      channelId: 'system',
      priority: 'default',
      actions: [],
      deepLink: '/settings/notification-lab',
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
      eventKey: 'lab.messaging',
      title: 'Ravi (Your Pilot)',
      body: 'I am near Gate 2 in a white Swift.',
      style: 'messaging',
      color: '#0D9488',
      channelId: 'chat_messages',
      priority: 'high',
      actions: [{ id: 'reply', title: 'Reply', intent: 'api_call' }],
      deepLink: '/settings/notification-lab',
    },
  },
  {
    id: 'inbox',
    group: 'Chat & Digest',
    title: 'Smart Digest Stack',
    subtitle: 'Multi-line daily rides & savings summary',
    tag: 'inbox',
    accent: '#0891B2',
    largeIcon: ICON_OK,
    icon: 'inbox',
    payload: {
      eventKey: 'lab.inbox',
      title: 'Today on Kwiqdo (4 updates)',
      body: 'Expand to read all updates.',
      style: 'inbox',
      inboxLines: [
        'Ride #4821 completed · Saved ₹24',
        'Parcel #P109 delivered to Madhapur',
        'Pass renewal due in 3 days',
        'Airport flat fare ₹499 active',
      ],
      color: '#04A353',
      channelId: 'system',
      priority: 'default',
      actions: [],
      deepLink: '/settings/notification-lab',
    },
  },
];

const CHANNELS: { id: ExtendedChannelId; label: string; color: string }[] = [
  { id: 'ride_alerts', label: 'Ride (custom)', color: '#04A353' },
  { id: 'chat_messages', label: 'Chat (pop)', color: '#0D9488' },
  { id: 'parcels', label: 'Parcel (bell)', color: '#0284C7' },
  { id: 'sos_critical', label: 'SOS (alarm)', color: '#DC2626' },
  { id: 'promos', label: 'Promo (chime)', color: '#D97706' },
  { id: 'system', label: 'System (chime)', color: '#475569' },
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
    if (!__DEV__) return;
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

  if (!__DEV__) return null;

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
        setLastEvent(id ? `Sent "${preset.title}" (${preset.tag}) with sound.` : `Skipped "${preset.title}".`);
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
      { current: 20, title: 'Step 1/3 · Searching', body: 'Contacting nearby pilots…' },
      { current: 60, title: 'Step 2/3 · Pilot Assigned', body: 'Ravi is 3 min away.' },
      { current: 100, title: 'Step 3/3 · Pilot Arrived!', body: 'Share PIN 4829 to start.' },
    ];
    setLastEvent('Running live update (same notificationId) over 4s…');
    steps.forEach((s, idx) => {
      timersRef.current.push(
        setTimeout(() => {
          void renderRichNotification(
            {
              pushEngine: 'notifee_v2',
              richPayload: JSON.stringify({
                eventKey: 'lab.live_sequence',
                notificationId: 'lab_cust_live_seq',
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
          eventKey: `lab.channel.${ch.id}`,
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
            <Text style={styles.heroTitle}>Kwiqdo Notifee Lab</Text>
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
