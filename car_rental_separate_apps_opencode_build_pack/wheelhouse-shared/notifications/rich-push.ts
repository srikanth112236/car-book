export const RICH_PUSH_STYLES = [
  'text',
  'big_text',
  'image',
  'actions',
  'progress',
  'inbox',
  'messaging',
  'fullscreen',
] as const;

export type RichPushStyle = (typeof RICH_PUSH_STYLES)[number];

export const PUSH_PLATFORMS = ['android', 'ios', 'web'] as const;
export type PushPlatform = (typeof PUSH_PLATFORMS)[number];

export const PUSH_CHANNEL_IDS = [
  'ride_alerts',
  'chat_messages',
  'parcels',
  'promos',
  'system',
] as const;
export type PushChannelId = (typeof PUSH_CHANNEL_IDS)[number];

export const PUSH_PRIORITIES = ['high', 'default', 'low'] as const;
export type PushPriority = (typeof PUSH_PRIORITIES)[number];

export const RICH_PUSH_ACTION_INTENTS = [
  'open_screen',
  'api_call',
  'dismiss',
] as const;
export type RichPushActionIntent = (typeof RICH_PUSH_ACTION_INTENTS)[number];

export const PROGRESS_VARIANTS = [
  'determinate',
  'indeterminate',
  'countdown',
  'milestones',
] as const;
export type ProgressVariant = (typeof PROGRESS_VARIANTS)[number];

export interface RichPushAction {
  id: string;
  title: string;
  intent: RichPushActionIntent;
  route?: string;
  apiPath?: string;
  destructive?: boolean;
}

export interface RichPushPlatformOverride {
  enabled?: boolean;
  style?: RichPushStyle;
  sound?: string;
  channelId?: PushChannelId;
  priority?: PushPriority;
  imageUrl?: string;
  actions?: RichPushAction[];
}

export interface RichPushConfig {
  style: RichPushStyle;
  enabled: boolean;
  templateVersion: 1 | 2;
  color: string;
  channelId: PushChannelId;
  priority: PushPriority;
  sound?: string;
  imageUrl?: string;
  largeIconUrl?: string;
  htmlBody?: string;
  inboxLines?: string[];
  progress?: {
    max: number;
    current: number;
    indeterminate?: boolean;
    variant?: ProgressVariant;
    countdownSeconds?: number;
    steps?: string[];
  };
  notificationId?: string;
  actions?: RichPushAction[];
  collapseKey?: string;
  ttlSeconds?: number;
  platforms?: Partial<Record<PushPlatform, RichPushPlatformOverride>>;
}

export interface RichPushResolvedPayload {
  eventKey: string;
  title: string;
  body: string;
  style: RichPushStyle;
  color: string;
  channelId: PushChannelId;
  priority: PushPriority;
  sound?: string;
  imageUrl?: string;
  largeIconUrl?: string;
  htmlBody?: string;
  inboxLines?: string[];
  progress?: {
    max: number;
    current: number;
    indeterminate?: boolean;
    variant?: ProgressVariant;
    countdownSeconds?: number;
    steps?: string[];
  };
  notificationId?: string;
  actions: RichPushAction[];
  deepLink?: string;
  collapseKey?: string;
  meta?: Record<string, string>;
}

export const DEFAULT_RICH_PUSH_COLOR = '#04A353';
export const MAX_RICH_PUSH_ACTIONS = 3;
export const MAX_ACTION_TITLE_LEN = 20;
export const MAX_INBOX_LINES = 6;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function isSafeHttpsUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 1024) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    if (/\.svg(\?|$)/i.test(parsed.pathname)) return false;
    return true;
  } catch {
    return false;
  }
}

export function isValidRichPushStyle(value: unknown): value is RichPushStyle {
  return (
    typeof value === 'string' &&
    (RICH_PUSH_STYLES as readonly string[]).includes(value)
  );
}

export function sanitizeRichPushHtml(input?: string): string | undefined {
  if (typeof input !== 'string') return undefined;
  const trimmed = input.trim();
  if (!trimmed) return undefined;
  // Allow only basic Android Html.fromHtml tags: b, i, u, strong, em, br, font[color]
  return trimmed
    .replace(/<(script|style|iframe|object|embed)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<\/?(?!\/?(?:b|i|u|strong|em|br|font)\b)[^>]+>/gi, '')
    .slice(0, 1000);
}

export interface RichPushValidationResult {
  ok: boolean;
  errors: string[];
  value?: RichPushConfig;
}

export function validateRichPushConfig(raw: unknown): RichPushValidationResult {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['pushConfig must be an object'] };
  }
  const input = raw as Record<string, unknown>;

  const style: RichPushStyle = isValidRichPushStyle(input.style)
    ? input.style
    : 'text';
  if (input.style !== undefined && !isValidRichPushStyle(input.style)) {
    errors.push(`style must be one of: ${RICH_PUSH_STYLES.join(', ')}`);
  }

  const enabled = input.enabled === undefined ? true : Boolean(input.enabled);
  const templateVersion: 1 | 2 = input.templateVersion === 2 ? 2 : 1;

  const colorRaw =
    typeof input.color === 'string' && input.color.trim()
      ? input.color.trim()
      : DEFAULT_RICH_PUSH_COLOR;
  if (!HEX_COLOR_RE.test(colorRaw)) {
    errors.push('color must be a 6-digit hex color such as #04A353');
  }

  const channelIdRaw =
    typeof input.channelId === 'string' && input.channelId.trim()
      ? input.channelId.trim()
      : 'system';
  if (!(PUSH_CHANNEL_IDS as readonly string[]).includes(channelIdRaw)) {
    errors.push(`channelId must be one of: ${PUSH_CHANNEL_IDS.join(', ')}`);
  }

  const priorityRaw =
    typeof input.priority === 'string' && input.priority.trim()
      ? input.priority.trim()
      : style === 'fullscreen'
        ? 'high'
        : 'default';
  if (!(PUSH_PRIORITIES as readonly string[]).includes(priorityRaw)) {
    errors.push(`priority must be one of: ${PUSH_PRIORITIES.join(', ')}`);
  }

  let imageUrl: string | undefined;
  if (input.imageUrl !== undefined && input.imageUrl !== null && String(input.imageUrl).trim() !== '') {
    if (!isSafeHttpsUrl(input.imageUrl)) {
      errors.push('imageUrl must be a valid https:// URL (no SVG allowed)');
    } else {
      imageUrl = input.imageUrl.trim();
    }
  }

  let largeIconUrl: string | undefined;
  if (
    input.largeIconUrl !== undefined &&
    input.largeIconUrl !== null &&
    String(input.largeIconUrl).trim() !== ''
  ) {
    if (!isSafeHttpsUrl(input.largeIconUrl)) {
      errors.push('largeIconUrl must be a valid https:// URL (no SVG allowed)');
    } else {
      largeIconUrl = input.largeIconUrl.trim();
    }
  }

  const actions: RichPushAction[] = [];
  if (Array.isArray(input.actions)) {
    if (input.actions.length > MAX_RICH_PUSH_ACTIONS) {
      errors.push(`actions supports at most ${MAX_RICH_PUSH_ACTIONS} buttons`);
    }
    const seenIds = new Set<string>();
    for (const item of input.actions.slice(0, MAX_RICH_PUSH_ACTIONS)) {
      if (!item || typeof item !== 'object') {
        errors.push('each action must be an object');
        continue;
      }
      const a = item as Record<string, unknown>;
      const id = String(a.id ?? '').trim();
      const title = String(a.title ?? '').trim();
      const intent = String(a.intent ?? 'open_screen').trim() as RichPushActionIntent;
      if (!id || !/^[a-z0-9_-]{1,32}$/i.test(id)) {
        errors.push('action.id must match /^[a-z0-9_-]{1,32}$/i');
        continue;
      }
      if (seenIds.has(id)) {
        errors.push(`duplicate action.id: ${id}`);
        continue;
      }
      seenIds.add(id);
      if (!title || title.length > MAX_ACTION_TITLE_LEN) {
        errors.push(`action.title must be 1–${MAX_ACTION_TITLE_LEN} characters`);
        continue;
      }
      if (!(RICH_PUSH_ACTION_INTENTS as readonly string[]).includes(intent)) {
        errors.push(`action.intent must be one of: ${RICH_PUSH_ACTION_INTENTS.join(', ')}`);
        continue;
      }
      actions.push({
        id,
        title,
        intent,
        ...(typeof a.route === 'string' && a.route.trim() ? { route: a.route.trim().slice(0, 200) } : {}),
        ...(typeof a.apiPath === 'string' && a.apiPath.trim() ? { apiPath: a.apiPath.trim().slice(0, 200) } : {}),
        ...(typeof a.destructive === 'boolean' ? { destructive: a.destructive } : {}),
      });
    }
  }

  const inboxLines: string[] = [];
  if (Array.isArray(input.inboxLines)) {
    for (const line of input.inboxLines.slice(0, MAX_INBOX_LINES)) {
      const cleaned = String(line ?? '').trim();
      if (cleaned) inboxLines.push(cleaned.slice(0, 120));
    }
  }

  let progress: RichPushConfig['progress'];
  if (input.progress && typeof input.progress === 'object') {
    const p = input.progress as Record<string, unknown>;
    const max = Math.max(1, Math.min(100, Number(p.max ?? 100) || 100));
    const current = Math.max(0, Math.min(max, Number(p.current ?? 0) || 0));
    const variant =
      typeof p.variant === 'string' && (PROGRESS_VARIANTS as readonly string[]).includes(p.variant)
        ? (p.variant as ProgressVariant)
        : undefined;
    const countdownSeconds =
      p.countdownSeconds !== undefined
        ? Math.max(10, Math.min(7200, Math.round(Number(p.countdownSeconds) || 300)))
        : undefined;
    const steps = Array.isArray(p.steps)
      ? p.steps.slice(0, 5).map((s) => String(s ?? '').trim().slice(0, 24)).filter(Boolean)
      : undefined;
    progress = {
      max,
      current,
      ...(typeof p.indeterminate === 'boolean' ? { indeterminate: p.indeterminate } : {}),
      ...(variant ? { variant } : {}),
      ...(countdownSeconds ? { countdownSeconds } : {}),
      ...(steps && steps.length > 0 ? { steps } : {}),
    };
  }

  const platforms: Partial<Record<PushPlatform, RichPushPlatformOverride>> = {};
  if (input.platforms && typeof input.platforms === 'object') {
    const rawPlatforms = input.platforms as Record<string, unknown>;
    for (const plat of PUSH_PLATFORMS) {
      const ov = rawPlatforms[plat];
      if (!ov || typeof ov !== 'object') continue;
      const o = ov as Record<string, unknown>;
      const entry: RichPushPlatformOverride = {};
      if (typeof o.enabled === 'boolean') entry.enabled = o.enabled;
      if (isValidRichPushStyle(o.style)) entry.style = o.style;
      if (typeof o.sound === 'string' && o.sound.trim()) entry.sound = o.sound.trim().slice(0, 64);
      if (typeof o.channelId === 'string' && (PUSH_CHANNEL_IDS as readonly string[]).includes(o.channelId)) {
        entry.channelId = o.channelId as PushChannelId;
      }
      if (typeof o.priority === 'string' && (PUSH_PRIORITIES as readonly string[]).includes(o.priority)) {
        entry.priority = o.priority as PushPriority;
      }
      if (isSafeHttpsUrl(o.imageUrl)) entry.imageUrl = o.imageUrl.trim();
      if (Object.keys(entry).length > 0) platforms[plat] = entry;
    }
  }

  const ttlSeconds =
    input.ttlSeconds !== undefined
      ? Math.max(60, Math.min(2419200, Math.round(Number(input.ttlSeconds) || 3600)))
      : undefined;

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    errors: [],
    value: {
      style,
      enabled,
      templateVersion,
      color: colorRaw,
      channelId: channelIdRaw as PushChannelId,
      priority: priorityRaw as PushPriority,
      ...(typeof input.sound === 'string' && input.sound.trim()
        ? { sound: input.sound.trim().slice(0, 64) }
        : {}),
      ...(imageUrl ? { imageUrl } : {}),
      ...(largeIconUrl ? { largeIconUrl } : {}),
      ...(typeof input.htmlBody === 'string' && input.htmlBody.trim()
        ? { htmlBody: sanitizeRichPushHtml(input.htmlBody) }
        : {}),
      ...(inboxLines.length > 0 ? { inboxLines } : {}),
      ...(progress ? { progress } : {}),
      ...(actions.length > 0 ? { actions } : {}),
      ...(typeof input.collapseKey === 'string' && input.collapseKey.trim()
        ? { collapseKey: input.collapseKey.trim().slice(0, 64) }
        : {}),
      ...(ttlSeconds ? { ttlSeconds } : {}),
      ...(Object.keys(platforms).length > 0 ? { platforms } : {}),
    },
  };
}

export function resolveRichPushForPlatform(
  config: RichPushConfig | undefined,
  platform: PushPlatform,
): { enabled: boolean; effective: RichPushConfig } {
  const base: RichPushConfig = config ?? {
    style: 'text',
    enabled: true,
    templateVersion: 1,
    color: DEFAULT_RICH_PUSH_COLOR,
    channelId: 'system',
    priority: 'default',
  };
  const override = base.platforms?.[platform];
  const enabled = override?.enabled !== undefined ? override.enabled : base.enabled;
  return {
    enabled,
    effective: {
      ...base,
      ...(override?.style ? { style: override.style } : {}),
      ...(override?.sound ? { sound: override.sound } : {}),
      ...(override?.channelId ? { channelId: override.channelId } : {}),
      ...(override?.priority ? { priority: override.priority } : {}),
      ...(override?.imageUrl ? { imageUrl: override.imageUrl } : {}),
      ...(override?.actions ? { actions: override.actions } : {}),
    },
  };
}
