import {
  CAPTAIN_EVENT_STYLE_MAP,
  CUSTOMER_EVENT_STYLE_MAP,
  getDefaultEventStyleRule,
  getDefaultRichPushConfig,
} from '../../../wheelhouse-shared/notifications/event-style-map';
import { buildFcmRichMessage } from './fcm-rich-payload';

describe('event-style-map (Phase 2)', () => {
  it('covers all 52 customer and 36 captain catalog events', () => {
    expect(Object.keys(CUSTOMER_EVENT_STYLE_MAP).length).toBe(52);
    expect(Object.keys(CAPTAIN_EVENT_STYLE_MAP).length).toBe(36);
  });

  it('produces valid notifee_v2 payloads for urgent, chat, and parcel events', () => {
    const offerRule = getDefaultEventStyleRule('offer.ride_offer', 'captain');
    expect(offerRule?.style).toBe('fullscreen');
    expect(offerRule?.sound).toBe('kwiqdo_urgent_sos');
    expect(offerRule?.meta?.loopSound).toBe('true');

    const chatCfg = getDefaultRichPushConfig('chat.message', 'customer');
    const chatMsg = buildFcmRichMessage({
      eventKey: 'chat.message',
      title: 'Ravi',
      body: 'At gate 2',
      pushConfig: chatCfg,
      clientPushEngine: 'notifee_v2',
      richEnabled: true,
    });
    expect(chatMsg.mode).toBe('notifee_v2');
    expect(chatMsg.data.pushEngine).toBe('notifee_v2');
    const parsed = JSON.parse(chatMsg.data.richPayload);
    expect(parsed.style).toBe('messaging');
    expect(parsed.channelId).toBe('chat_messages');
    expect(parsed.sound).toBe('kwiqdo_chat_pop');
    expect(parsed.actions[0].id).toBe('reply');

    const parcelCfg = getDefaultRichPushConfig('delivery.picked_up', 'customer');
    expect(parcelCfg.channelId).toBe('parcels');
    expect(parcelCfg.sound).toBe('kwiqdo_arrived');
    expect(parcelCfg.progress?.variant).toBe('milestones');
  });

  it('returns safe default config for unknown events', () => {
    const fallback = getDefaultRichPushConfig('custom.unknown', 'customer');
    expect(fallback.templateVersion).toBe(2);
    expect(fallback.enabled).toBe(true);
    expect(fallback.channelId).toBe('system');
  });
});
