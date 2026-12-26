import notifee, {
  AndroidImportance,
  AndroidStyle,
  AndroidVisibility,
  EventType,
  type AndroidAction,
  type Event,
  type NotificationAndroid,
} from '@notifee/react-native';
import { Platform } from 'react-native';
import type {
  PushChannelId,
  RichPushResolvedPayload,
} from '../../../wheelhouse-shared/notifications/rich-push';

const DEFAULT_COLOR = '#04A353';
const SMALL_ICON = 'notification_icon';

let channelsReady = false;

export async function ensureRichPushChannels(): Promise<void> {
  if (Platform.OS !== 'android' || channelsReady) return;
  const defs: {
    id: PushChannelId;
    name: string;
    importance: AndroidImportance;
    vibration: boolean;
    bypassDnd?: boolean;
  }[] = [
    {
      id: 'ride_alerts',
      name: 'Ride Alerts',
      importance: AndroidImportance.HIGH,
      vibration: true,
      bypassDnd: true,
    },
    {
      id: 'chat_messages',
      name: 'Chat Messages',
      importance: AndroidImportance.HIGH,
      vibration: true,
    },
    {
      id: 'parcels',
      name: 'Parcel Updates',
      importance: AndroidImportance.HIGH,
      vibration: true,
    },
    {
      id: 'promos',
      name: 'Offers & Rewards',
      importance: AndroidImportance.DEFAULT,
      vibration: false,
    },
    {
      id: 'system',
      name: 'System & Account',
      importance: AndroidImportance.DEFAULT,
      vibration: false,
    },
  ];

  await Promise.all(
    defs.map((d) =>
      notifee.createChannel({
        id: d.id,
        name: d.name,
        importance: d.importance,
        vibration: d.vibration,
        visibility: AndroidVisibility.PUBLIC,
        ...(d.bypassDnd ? { bypassDnd: true } : {}),
        lights: true,
        lightColor: DEFAULT_COLOR,
      }),
    ),
  );
  channelsReady = true;
}

export function parseRichPushPayload(
  data?: Record<string, unknown>,
): RichPushResolvedPayload | null {
  if (!data) return null;
  const raw = data.richPayload;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw) as RichPushResolvedPayload;
      if (parsed && typeof parsed === 'object' && parsed.title) {
        return {
          ...parsed,
          actions: Array.isArray(parsed.actions) ? parsed.actions.slice(0, 3) : [],
          color: parsed.color || DEFAULT_COLOR,
          channelId: parsed.channelId || 'system',
          style: parsed.style || 'text',
        };
      }
    } catch {
      // fall through to minimal payload below
    }
  }
  const title = typeof data.title === 'string' ? data.title.trim() : '';
  const body = typeof data.body === 'string' ? data.body.trim() : '';
  if (!title && !body) return null;
  return {
    eventKey: typeof data.eventKey === 'string' ? data.eventKey : 'system',
    title: title || 'Kwiqdo Pilot',
    body,
    style: 'text',
    color: DEFAULT_COLOR,
    channelId: 'system',
    priority: 'default',
    actions: [],
    ...(typeof data.deepLink === 'string' ? { deepLink: data.deepLink } : {}),
  };
}

function buildActions(payload: RichPushResolvedPayload): AndroidAction[] {
  return (payload.actions ?? []).slice(0, 3).map((act) => ({
    title: act.title,
    pressAction: {
      id: act.id,
      ...(act.intent === 'open_screen' ? { launchActivity: 'default' } : {}),
    },
  }));
}

export async function renderRichNotification(
  data?: Record<string, unknown>,
): Promise<string | null> {
  const payload = parseRichPushPayload(data);
  if (!payload) return null;

  await ensureRichPushChannels();

  const android: NotificationAndroid = {
    channelId: payload.channelId || 'system',
    smallIcon: SMALL_ICON,
    color: payload.color || DEFAULT_COLOR,
    pressAction: { id: 'default', launchActivity: 'default' },
    visibility: AndroidVisibility.PUBLIC,
    ...(payload.largeIconUrl ? { largeIcon: payload.largeIconUrl } : {}),
    ...(payload.actions.length > 0 ? { actions: buildActions(payload) } : {}),
    ...(payload.notificationId ? { tag: payload.notificationId } : {}),
    ...(payload.progress
      ? {
          progress: {
            max: payload.progress.max,
            current: payload.progress.current,
            indeterminate:
              payload.progress.variant === 'indeterminate' ||
              Boolean(payload.progress.indeterminate),
          },
          ...(payload.progress.variant === 'countdown' && payload.progress.countdownSeconds
            ? {
                showChronometer: true,
                chronometerDirection: 'down' as const,
                timestamp: Date.now() + payload.progress.countdownSeconds * 1000,
              }
            : {}),
        }
      : {}),
    ...(payload.style === 'fullscreen'
      ? {
          fullScreenAction: { id: 'default', launchActivity: 'default' },
          importance: AndroidImportance.HIGH,
        }
      : {}),
  };

  if (payload.style === 'big_text') {
    android.style = {
      type: AndroidStyle.BIGTEXT,
      text: payload.htmlBody || payload.body,
    };
  } else if (payload.style === 'image' && payload.imageUrl) {
    android.style = {
      type: AndroidStyle.BIGPICTURE,
      picture: payload.imageUrl,
    };
  } else if (payload.style === 'inbox' && payload.inboxLines?.length) {
    android.style = {
      type: AndroidStyle.INBOX,
      lines: payload.inboxLines.slice(0, 6),
    };
  } else if (payload.style === 'messaging') {
    android.style = {
      type: AndroidStyle.MESSAGING,
      person: { name: 'Kwiqdo Pilot' },
      messages: [
        {
          text: payload.body,
          timestamp: Date.now(),
          person: {
            name: payload.title,
            ...(payload.largeIconUrl ? { icon: payload.largeIconUrl } : {}),
          },
        },
      ],
    };
  }

  try {
    return await notifee.displayNotification({
      ...(payload.notificationId ? { id: payload.notificationId } : {}),
      title: payload.title,
      body:
        payload.progress?.variant === 'milestones' && payload.progress.steps?.length
          ? `${payload.body}\n${payload.progress.steps
              .map((s, i) => (i < Math.round((payload.progress!.current / payload.progress!.max) * payload.progress!.steps!.length) ? `● ${s}` : `○ ${s}`))
              .join('  →  ')}`
          : payload.htmlBody || payload.body,
      data: {
        eventKey: payload.eventKey,
        ...(payload.deepLink ? { deepLink: payload.deepLink } : {}),
        ...(payload.meta ?? {}),
      },
      android,
    });
  } catch {
    // Graceful fallback: never silently drop a push if imageUrl download fails
    return await notifee.displayNotification({
      title: payload.title,
      body: payload.body,
      data: {
        eventKey: payload.eventKey,
        ...(payload.deepLink ? { deepLink: payload.deepLink } : {}),
      },
      android: {
        channelId: payload.channelId || 'system',
        smallIcon: SMALL_ICON,
        color: payload.color || DEFAULT_COLOR,
        pressAction: { id: 'default', launchActivity: 'default' },
      },
    });
  }
}

export function registerRichPushEventHandler(
  onNavigate: (deepLink: string) => void,
  onAction?: (actionId: string, data: Record<string, string>) => void,
): () => void {
  const handle = ({ type, detail }: Event) => {
    const data = (detail.notification?.data ?? {}) as Record<string, string>;
    if (type === EventType.PRESS && data.deepLink) {
      onNavigate(data.deepLink);
    } else if (type === EventType.ACTION_PRESS && detail.pressAction?.id) {
      const actionId = detail.pressAction.id;
      if (actionId === 'dismiss' && detail.notification?.id) {
        void notifee.cancelNotification(detail.notification.id);
        return;
      }
      if (onAction) onAction(actionId, data);
      else if (data.deepLink) onNavigate(data.deepLink);
    }
  };
  return notifee.onForegroundEvent(handle);
}
