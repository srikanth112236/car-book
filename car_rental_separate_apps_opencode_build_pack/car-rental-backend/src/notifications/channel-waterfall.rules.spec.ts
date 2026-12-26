import { decideWaterfallChannel } from './channel-waterfall.rules';

describe('channel-waterfall.rules (Phase R6)', () => {
  const base = {
    eventKey: 'ride.driver_arrived',
    priority: 'critical' as const,
    acknowledged: false,
    appForeground: false,
    socketConnected: false,
    pushEnabled: true,
    promoChannelMuted: false,
    nowMs: 1_000_000,
    whatsappOptedIn: true,
    smsAvailable: true,
    ivrAvailable: true,
    fallbackAlreadySent: false,
  };

  it('short-circuits on ack and prefers free foreground socket', () => {
    expect(decideWaterfallChannel({ ...base, acknowledged: true }).channel).toBe('none');
    expect(
      decideWaterfallChannel({ ...base, appForeground: true, socketConnected: true }).channel,
    ).toBe('in_app_socket');
  });

  it('sends Notifee push first, waits 2 min, then escalates critical events', () => {
    expect(decideWaterfallChannel(base).channel).toBe('notifee_push');

    // Only 60s elapsed -> still wait
    expect(
      decideWaterfallChannel({ ...base, pushSentAtMs: base.nowMs - 60_000 }).channel,
    ).toBe('none');

    // 2m elapsed -> WhatsApp
    const esc = decideWaterfallChannel({ ...base, pushSentAtMs: base.nowMs - 120_000 });
    expect(esc.channel).toBe('whatsapp');
    expect(esc.escalated).toBe(true);

    // SOS escalates to IVR
    const sos = decideWaterfallChannel({
      ...base,
      eventKey: 'safety.sos_triggered',
      pushSentAtMs: base.nowMs - 120_000,
    });
    expect(sos.channel).toBe('ivr');
  });

  it('never escalates promos and routes muted promo channel to inbox', () => {
    expect(
      decideWaterfallChannel({
        ...base,
        eventKey: 'pass.upsell',
        priority: 'promo',
        pushSentAtMs: base.nowMs - 300_000,
      }).channel,
    ).toBe('none');

    expect(
      decideWaterfallChannel({
        ...base,
        eventKey: 'pass.upsell',
        priority: 'promo',
        promoChannelMuted: true,
      }).channel,
    ).toBe('in_app_inbox');
  });
});
